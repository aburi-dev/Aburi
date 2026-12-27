import { commandSearchOf } from "@aburi/core"
import { SYMBOL_CHANGE_STATUSES } from "@aburi/types"
import { Command } from "commander"
import { DIFF_JSON_FILENAME, DIFF_MD_FILENAME } from "./artifact-paths"
import {
  collect,
  collectGlob,
  definedOnly,
  deriveFormat,
  deriveStrict,
  type OutputFormat,
  parseConcurrency,
  parseFailOnScope,
  parseFormat,
  parseLogLevel,
  parseMaxBytes,
  parsePath,
  parseRef,
  refuseRepeatedValues,
} from "./cli-options"
import { runDiff } from "./commands/diff"
import { runDoctor } from "./commands/doctor"
import { type CoverageDoubt, runExplain } from "./commands/explain"
import { type InitReport, runInit } from "./commands/init"
import { runScan } from "./commands/scan"
import { configPlacementLine } from "./commands/scan-incidents"
import type { ScanReport } from "./commands/scan-report"
import { runServe } from "./commands/serve"
import { runVocab, type VocabQuery } from "./commands/vocab"
import { runWatch, type WatchedDiff } from "./commands/watch"
import { resolveConfigPath } from "./config-path"
import { type LogLevel, readEnv } from "./env"
import { assertNever, CliError, errorCode } from "./errors"
import { EXIT, type ExitCode } from "./exit-codes"
import { FailOnParseError, type FailOnScope, formatTriggered } from "./fail-on"
import { readGeneratorInfo } from "./generator-info"
import { candidateListing } from "./listing"
import type { LogWrite } from "./logger"
import { showDiffProgress, showScanProgress, showWatchProgress } from "./progress"
import { reserveStdout } from "./serve/stdout-guard"
import { parseSourceUrl } from "./source-url"
import {
  createTerminal,
  type Terminal,
  type TerminalMode,
  terminalMode,
  toneOfLevel,
} from "./terminal"
import { describeWorkspaceDetection, UNNAMEABLE_BECAUSE } from "./unresolved-report"
import { VOCAB_DISCOVERED_FILENAME } from "./vocab-discovered"
import { workingDirectory } from "./working-directory"

export interface RunCliOptions {
  argv: readonly string[]
  /** What `aburi serve` reads its client's messages from. */
  stdin?: NodeJS.ReadableStream
  stdout?: NodeJS.WritableStream
  stderr?: NodeJS.WritableStream
  env?: NodeJS.ProcessEnv
  cwd?: string
  /** Ends `aburi watch`, at exit 0, which otherwise runs until the process ends. */
  signal?: AbortSignal
}

export async function runCli(options: RunCliOptions): Promise<ExitCode> {
  const stdout = options.stdout ?? process.stdout
  const stderr = options.stderr ?? process.stderr
  const env = readEnv(options.env ?? process.env)
  const startedIn = options.cwd ?? process.cwd()
  // Settled by the preAction hook below, before any command reads it.
  let cwd = startedIn

  const { version } = await readGeneratorInfo()
  const program = new Command()
  const globals = () => program.opts<{ cwd?: string; logLevel?: LogLevel; ci?: boolean }>()
  const ciMode = (): boolean => env.ci || globals().ci === true
  // From argv, not Commander: an argument error before `--no-color` ends the parse before it is set.
  const colorOption = !optionsBeforeOperands(options.argv).includes("--no-color")
  const mode = (): TerminalMode =>
    terminalMode({
      env,
      ci: ciMode(),
      colorOption,
      isTerminal: (stderr as { isTTY?: unknown }).isTTY === true,
    })
  const terminal = createTerminal(stderr, { mode })
  program
    .name("aburi")
    .description("Render meaningful code structure as IR for review")
    .version(version, "-v, --version")
    .option(
      "--cwd <path>",
      "run as if started in this directory: the config is looked for from there, and relative paths and git are read there",
      parsePath,
    )
    .option(
      "--log-level <level>",
      "the run's log on stderr: debug | info | warn | error (default: ABURI_LOG_LEVEL, or warn); info adds the files scan removes, debug each file extracted and why diff left a Symbol unpaired, and error shows none of it",
      parseLogLevel,
    )
    .option("--no-color", "no colour on stderr, whatever FORCE_COLOR says")
    .option(
      "--ci",
      "CI mode where CI is not set: no progress line, no colour unless FORCE_COLOR, and scan as under --no-timestamp",
    )
    .exitOverride()
    .configureOutput({
      writeOut: (str) => {
        stdout.write(str)
      },
      writeErr: (str) => {
        terminal.say(withoutFinalNewline(str))
      },
      outputError: (str) => {
        terminal.say(withoutFinalNewline(str), "error")
      },
    })
    // Commander copies help settings into a subcommand when `.command()` creates it.
    .configureHelp({ showGlobalOptions: true })
    .hook("preAction", () => {
      const requested = globals().cwd
      if (requested !== undefined) cwd = workingDirectory(startedIn, requested)
    })

  const warn = (message: string): void => {
    terminal.say(message, "warning")
  }
  const log: LogWrite = (line, level) => {
    terminal.say(withoutFinalNewline(line), toneOfLevel(level))
  }
  /** A result on stdout, below a progress line erased for good. */
  const out = (text: string): void => {
    terminal.endProgress()
    stdout.write(text)
  }
  /** `show`, when the progress line is shown at all, so that no scan reports to nothing. */
  const progressTo = <T>(show: (terminal: Terminal) => (progress: T) => void) =>
    mode().progress ? { progress: show(terminal) } : {}
  const logLevel = (): LogLevel | undefined => globals().logLevel ?? env.logLevel ?? undefined
  const failed = (error: unknown): ExitCode => handleError(error, terminal, logLevel() === "debug")
  let capturedExitCode: ExitCode = EXIT.SUCCESS
  const runCommand = (command: () => Promise<ExitCode | undefined>): (() => Promise<void>) => {
    return async () => {
      try {
        capturedExitCode = (await command()) ?? EXIT.SUCCESS
      } catch (error) {
        capturedExitCode = failed(error)
      } finally {
        terminal.endProgress()
      }
    }
  }

  program
    .command("init")
    .description("Generate aburi.json from autodetect")
    .option(
      "--output <path>",
      "output path (default: the config read from here up to the workspace root, or aburi.json at that root)",
      parsePath,
    )
    .option("--force", "overwrite existing config")
    .option(
      "--with-suggestions",
      "name the detected plugins the workspace has not installed, and the command that installs them",
    )
    .option(
      "--respect-gitignore",
      "honour .gitignore in the language census and the nx project search",
    )
    .option(
      "--no-respect-gitignore",
      "ignore .gitignore in the language census and the nx project search",
    )
    .action(
      (cmdOptions: {
        output?: string
        force?: boolean
        withSuggestions?: boolean
        respectGitignore?: boolean
      }) =>
        runCommand(async () => {
          const report = await runInit({
            cwd,
            commandSearch: commandSearchOf(options.env ?? process.env),
            log,
            ...definedOnly({ logLevel: logLevel() }),
            ...definedOnly({
              output: cmdOptions.output,
              force: cmdOptions.force,
              withSuggestions: cmdOptions.withSuggestions,
              respectGitignore: cmdOptions.respectGitignore,
            }),
          })
          out(`✓ Wrote ${report.outputPath}\n`)
          if (report.overwrote) {
            warn(`⚠ Overwrote ${report.outputPath}; the config that was there is gone.`)
          }
          if (report.hidden !== null) {
            warn(
              `⚠ Discovery reads ${report.outputPath} first now, and never ${report.hidden} beside it. Remove that one.`,
            )
          }
          out(
            `  managers: ${report.detectedManagers.join(", ") || "—"}\n` +
              `  languages: ${languagesLine(report)}\n` +
              `  frameworks: ${report.detectedFrameworks.join(", ") || "—"}\n` +
              `  effects: ${report.effectsPlugins.join(", ") || "—"}\n` +
              `  components: ${report.componentCount}\n`,
          )
          if (report.languageServers.length > 0) {
            const servers = report.languageServers.map(
              ({ language, command, found, refusal }) =>
                `${language}: ${command}, ${found ? "found" : "not found"}${refusal === null ? "" : `, but ${refusal}`}`,
            )
            out(`  lsp: off (${servers.join("; ")})\n`)
          }
          if (report.installCommand !== null) {
            out(`  suggested: ${report.suggestedPlugins.join(", ")}\n`)
            out(`  install: ${report.installCommand}\n`)
          }
          if (report.languageServerInstallCommand !== null) {
            out(`  lsp install: ${report.languageServerInstallCommand}\n`)
          }
          const placement = configPlacementLine(report.outputPath, report.workspaceRoot)
          if (placement !== null) warn(`⚠ ${placement}`)
          for (const line of describeWorkspaceDetection(report)) warn(`⚠ ${line}`)
          if (report.outsideLanguages.length > 0) {
            const counted = report.outsideLanguages.map(
              ({ language, files }) => `${files} ${language}`,
            )
            const detected =
              report.uninstalledDetectors.length === 0
                ? ""
                : `, or install ${report.uninstalledDetectors.join(", ")} and run \`aburi init --force\` ` +
                  "to have the projects detected there written too"
            warn(
              `⚠ No component written holds these files: ${counted.join(", ")}. Add their ` +
                `directories to components${detected}.`,
            )
          }
          if (report.uninstalledComponentDetectors.length > 0) {
            const detecting =
              report.uninstalledComponentDetectors.length === 1 ? "it detects" : "they detect"
            warn(
              `⚠ Install ${report.uninstalledComponentDetectors.join(" and ")} and run ` +
                `\`aburi init --force\` to have the projects ${detecting}, and the frameworks ` +
                "those depend on, written too.",
            )
          }
          if (report.languagePluginFailure !== null) {
            warn(
              "⚠ No language plugin's workspace detector was asked, so a workspace only one " +
                `detects is not among the components written: ${report.languagePluginFailure}`,
            )
          }
          if (report.unmappedLanguages.length > 0) {
            warn(
              `⚠ No language plugin ships for: ${report.unmappedLanguages.join(", ")}. ` +
                (report.unmappedLanguages.length < report.detectedLanguages.length
                  ? "No scan reads those files until a plugin that does is added to languages."
                  : `"languages" is empty, so \`aburi scan\` has nothing to parse with — add a plugin ref to aburi.json.`),
            )
          }
          if (report.unmappedFrameworks.length > 0) {
            warn(
              `⚠ No framework plugin ships for: ${report.unmappedFrameworks.join(", ")}. ` +
                `Those components will be scanned without framework classification.`,
            )
          }
          return report.exitCode
        })(),
    )

  program
    .command("scan")
    .description("Generate IR from the current workspace")
    .option(
      "--output-dir <path>",
      "output directory (default: config.output.dir, or .aburi)",
      parsePath,
    )
    .option(
      "--format <format>",
      "json | md | both (default: config.output.format, or both)",
      parseFormat,
    )
    .option("--no-md", "drop the Markdown output (conflicts with --format both/md)")
    .option("--no-json", "drop the IR JSON output (conflicts with --format both/json)")
    .option("--ignore <glob>", "additional ignore glob (repeatable)", collectGlob, [])
    .option("--respect-gitignore", "honour .gitignore patterns (overrides config)")
    .option("--no-respect-gitignore", "ignore .gitignore patterns (overrides config)")
    .option("--compact", "compact JSON output (overrides config.output.compact)")
    .option("--no-compact", "indented JSON output (overrides config.output.compact)")
    .option(
      "--graph",
      "also write a graph view to browse, at graph/index.html in the output directory",
    )
    .option("--quiet", "print the census lines alone, not the path of each artefact")
    .option(
      "--no-timestamp",
      "omit discoveredAt from aburi-vocab-discovered.json (default under CI)",
    )
    .option("--config <path>", "config file path", parsePath)
    .option("--lsp", "enable optional LSP enrichment (overrides config lsp.enabled=true)")
    .option("--no-lsp", "disable LSP enrichment (overrides config lsp.enabled=false)")
    .option("--strict", "stop at a value no plugin manifest declares (overrides config strict)")
    .option("--no-strict", "keep and record such values instead (overrides config strict)")
    .option(
      "--discover",
      `same as --no-strict: record undeclared values in ${VOCAB_DISCOVERED_FILENAME}`,
    )
    .option(
      "--concurrency <n>",
      "parser workers extracting files (default: one fewer than the processors; 1: none)",
      parseConcurrency,
    )
    .option("--no-cache", "neither read nor write the extraction cache under the output directory")
    .action(
      (cmdOptions: {
        outputDir?: string
        format?: OutputFormat
        md?: boolean
        json?: boolean
        ignore?: string[]
        respectGitignore?: boolean
        compact?: boolean
        graph?: boolean
        quiet?: boolean
        timestamp?: boolean
        config?: string
        lsp?: boolean
        strict?: boolean
        discover?: boolean
        concurrency?: number
        cache?: boolean
      }) =>
        runCommand(async () => {
          const report = await runScan({
            cwd,
            ...definedOnly({
              format: deriveFormat(cmdOptions),
              outputDir: cmdOptions.outputDir,
              ignore:
                cmdOptions.ignore !== undefined && cmdOptions.ignore.length > 0
                  ? cmdOptions.ignore
                  : undefined,
              respectGitignore: cmdOptions.respectGitignore,
              compact: cmdOptions.compact,
              graph: cmdOptions.graph,
              suppressTimestamp: cmdOptions.timestamp === false || ciMode() ? true : undefined,
              lsp: cmdOptions.lsp,
              strict: deriveStrict(cmdOptions),
              concurrency: cmdOptions.concurrency,
              cacheDirectory: cmdOptions.cache === false ? null : undefined,
              logLevel: logLevel(),
              configPath: resolveConfigPath(cmdOptions.config, env),
            }),
            log,
            ...progressTo(showScanProgress),
            incidents: { warn },
          })
          out(scanLines(report, null, cmdOptions.quiet === true))
          return report.exitCode
        })(),
    )

  program
    .command("watch")
    .description("Generate IR, then again on each change")
    .option(
      "--output-dir <path>",
      "output directory (default: config.output.dir, or .aburi)",
      parsePath,
    )
    .option(
      "--format <format>",
      "json | md | both (default: config.output.format, or both)",
      parseFormat,
    )
    .option("--no-md", "drop the Markdown output (conflicts with --format both/md)")
    .option("--no-json", "drop the IR JSON output (conflicts with --format both/json)")
    .option("--ignore <glob>", "additional ignore glob (repeatable)", collectGlob, [])
    .option("--respect-gitignore", "honour .gitignore patterns (overrides config)")
    .option("--no-respect-gitignore", "ignore .gitignore patterns (overrides config)")
    .option("--compact", "compact JSON output (overrides config.output.compact)")
    .option("--no-compact", "indented JSON output (overrides config.output.compact)")
    .option(
      "--graph",
      "also write a graph view to browse, at graph/index.html in the output directory",
    )
    .option("--quiet", "print the census lines alone, not the path of each artefact")
    .option(
      "--no-timestamp",
      "omit discoveredAt from aburi-vocab-discovered.json (default under CI)",
    )
    .option("--config <path>", "config file path", parsePath)
    .option("--lsp", "enable optional LSP enrichment (overrides config lsp.enabled=true)")
    .option("--no-lsp", "disable LSP enrichment (overrides config lsp.enabled=false)")
    .option("--strict", "stop at a value no plugin manifest declares (overrides config strict)")
    .option("--no-strict", "keep and record such values instead (overrides config strict)")
    .option(
      "--discover",
      `same as --no-strict: record undeclared values in ${VOCAB_DISCOVERED_FILENAME}`,
    )
    .option(
      "--concurrency <n>",
      "parser workers extracting files (default: one fewer than the processors; 1: none)",
      parseConcurrency,
    )
    .option("--no-cache", "neither read nor write the extraction cache under the output directory")
    .option(
      "--diff",
      `after each scan but the first, write the changes since the one before as aburi diff writes them (${DIFF_MD_FILENAME} and ${DIFF_JSON_FILENAME}, as --format says), and print their glyph line`,
    )
    .action(
      (cmdOptions: {
        outputDir?: string
        format?: OutputFormat
        md?: boolean
        json?: boolean
        ignore?: string[]
        respectGitignore?: boolean
        compact?: boolean
        graph?: boolean
        quiet?: boolean
        timestamp?: boolean
        config?: string
        lsp?: boolean
        strict?: boolean
        discover?: boolean
        concurrency?: number
        cache?: boolean
        diff?: boolean
      }) =>
        runCommand(async () => {
          await runWatch({
            cwd,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            ...definedOnly({
              format: deriveFormat(cmdOptions),
              outputDir: cmdOptions.outputDir,
              ignore:
                cmdOptions.ignore !== undefined && cmdOptions.ignore.length > 0
                  ? cmdOptions.ignore
                  : undefined,
              respectGitignore: cmdOptions.respectGitignore,
              compact: cmdOptions.compact,
              graph: cmdOptions.graph,
              suppressTimestamp: cmdOptions.timestamp === false || ciMode() ? true : undefined,
              lsp: cmdOptions.lsp,
              strict: deriveStrict(cmdOptions),
              concurrency: cmdOptions.concurrency,
              cacheDirectory: cmdOptions.cache === false ? null : undefined,
              logLevel: logLevel(),
              configPath: resolveConfigPath(cmdOptions.config, env),
              diff: cmdOptions.diff,
            }),
            log,
            warn,
            ...progressTo(showWatchProgress),
            onChange: (paths) => terminal.say(describeChange(paths)),
            onScan: ({ report, diff }) => out(scanLines(report, diff, cmdOptions.quiet === true)),
            onScanFailed: (error) => {
              failed(error)
            },
          })
          return EXIT.SUCCESS
        })(),
    )

  program
    .command("diff")
    .description("Compute the semantic diff between two IRs")
    .argument(
      "[refspec]",
      "<base>..<head> ref spec, or <base>...<head> to compare the head with the merge base of the two; a head naming the commit checked out is read from the working tree, uncommitted changes included",
    )
    .option("--base <path>", "base IR file", parsePath)
    .option("--head <path>", "head IR file", parsePath)
    .option(
      "--output-dir <path>",
      "output directory (default: config.output.dir, or .aburi)",
      parsePath,
    )
    .option(
      "--format <format>",
      "json | md | both (default: config.output.format, or both)",
      parseFormat,
    )
    .option(
      "--fail-on <spec>",
      "comma-separated CI gate spec (e.g. removed,route-removed,changed:>10), repeatable (default: the config's diff.failOn, read from the base revision first)",
      collect,
      [],
    )
    .option(
      "--fail-on-scope <scope>",
      "all, or non-test and exported comma-separated: --fail-on leaves out test code (the files config testFiles names, and what a Rust file marks for its tests), counts only the Symbols their modules export, or both (default: the config's diff.failOnScope, or all)",
      parseFailOnScope,
    )
    .option(
      "--filter <statuses>",
      `list only these statuses' changes in diff.md, comma-separated: ${SYMBOL_CHANGE_STATUSES.join(", ")} (diff.json, annotations.json and --fail-on still read every change)`,
    )
    .option("--compact", "compact JSON output (overrides config.output.compact)")
    .option("--no-compact", "indented JSON output (overrides config.output.compact)")
    .option(
      "--graph",
      "also write a graph view of the head, the changes laid over it, at graph/index.html in the output directory",
    )
    .option("--quiet", "print the glyph line alone")
    .option(
      "--max-bytes <n>",
      "cap diff.md at n UTF-8 bytes, shortening sections to names and then dropping them least-important-first (GitHub rejects a comment body over 65536)",
      parseMaxBytes,
    )
    .option(
      "--source-url <template>",
      "link each file:line in diff.md to this URL, {commit}, {path} and {line} filled in for the location's side (e.g. https://github.com/<owner>/<repo>/blob/{commit}/{path}#L{line})",
      parseSourceUrl,
    )
    .option(
      "--annotations",
      "also write annotations.json: the report's API, logic and type changes, new handlers and Symbols with effects, and removals, each at its Symbol's lines, for a code host to show beside the code",
    )
    .option("--parallel-scans", "scan the base and the head at once, even on a single CPU")
    .option(
      "--no-parallel-scans",
      "scan the base and then the head, which uses less memory (default: at once, unless on a single CPU)",
    )
    .option(
      "--concurrency <n>",
      "parser workers each scan extracts files on (default: one fewer than the processors, halved when the two scans run at once; 1: none)",
      parseConcurrency,
    )
    .option("--no-cache", "neither scan reads or writes the extraction cache they share")
    .option("--config <path>", "config file path", parsePath)
    .option(
      "--base-config <path>",
      "the config the base scan of a ref diff reads in place of the head's: a file, or base for the base revision's own copy of the head's config",
      parsePath,
    )
    .action(
      (
        refspec: string | undefined,
        cmdOptions: {
          base?: string
          head?: string
          outputDir?: string
          format?: OutputFormat
          failOn?: string[]
          failOnScope?: FailOnScope
          compact?: boolean
          graph?: boolean
          quiet?: boolean
          maxBytes?: number
          sourceUrl?: string
          annotations?: boolean
          filter?: string
          parallelScans?: boolean
          concurrency?: number
          cache?: boolean
          config?: string
          baseConfig?: string
        },
      ) =>
        runCommand(async () => {
          const report = await runDiff({
            cwd,
            refSpec: refspec ?? null,
            ...definedOnly({
              base: cmdOptions.base,
              head: cmdOptions.head,
              outputDir: cmdOptions.outputDir,
              format: cmdOptions.format,
              failOn:
                cmdOptions.failOn !== undefined && cmdOptions.failOn.length > 0
                  ? cmdOptions.failOn
                  : undefined,
              failOnScope: cmdOptions.failOnScope,
              compact: cmdOptions.compact,
              graph: cmdOptions.graph,
              maxBytes: cmdOptions.maxBytes,
              sourceUrl: cmdOptions.sourceUrl,
              annotations: cmdOptions.annotations,
              filter: cmdOptions.filter,
              parallelScans: cmdOptions.parallelScans,
              concurrency: cmdOptions.concurrency,
              cache: cmdOptions.cache,
              logLevel: logLevel(),
              configPath: resolveConfigPath(cmdOptions.config, env),
              baseConfig: cmdOptions.baseConfig,
            }),
            warn,
            log,
            ...progressTo(showDiffProgress),
          })
          out(`${report.summaryLine}\n`)
          if (cmdOptions.quiet !== true) {
            if (report.callResolutionLine !== null) {
              out(`${report.callResolutionLine}\n`)
            }
            if (report.diffMdPath !== null) out(`→ ${report.diffMdPath}\n`)
            if (report.annotationsPath !== null) out(`→ ${report.annotationsPath}\n`)
            if (report.graphPath !== null) out(`→ ${report.graphPath}\n`)
          }
          if (report.triggered !== null) {
            terminal.say(formatTriggered(report.triggered), "error")
          }
          return report.exitCode
        })(),
    )

  program
    .command("explain")
    .description(
      "Show details of a single Symbol, of a file's Symbols, or of the Symbols a pattern matches",
    )
    .argument(
      "<id-or-pattern>",
      "Symbol id, file path, qualified name or part of one, or glob over qualified names (* for any run, ? for one character)",
    )
    .option("--ir <path>", "existing IR file (skip auto-scan)", parsePath)
    .option("--output <path>", "write markdown to file instead of stdout", parsePath)
    .option("--no-rescan", "fail if IR is missing rather than scanning")
    .option(
      "--debug-resolution",
      "append the per-call resolution table (forces a rescan; incompatible with --ir / --no-rescan)",
    )
    .option(
      "--concurrency <n>",
      "parser workers the rescan extracts files on (default: one fewer than the processors; 1: none)",
      parseConcurrency,
    )
    .option("--no-cache", "the rescan neither reads nor writes the extraction cache")
    .option(
      "--max-bytes <n>",
      "cap the Markdown of a file's or a glob's Symbols at n UTF-8 bytes, keeping them in order under a note saying how many are shown",
      parseMaxBytes,
    )
    .option("--config <path>", "config file path", parsePath)
    .action(
      (
        argument: string,
        cmdOptions: {
          ir?: string
          output?: string
          rescan?: boolean
          debugResolution?: boolean
          concurrency?: number
          cache?: boolean
          maxBytes?: number
          config?: string
        },
      ) =>
        runCommand(async () => {
          const outcome = await runExplain({
            cwd,
            argument,
            ...definedOnly({
              irPath: cmdOptions.ir,
              outputPath: cmdOptions.output,
              noRescan: cmdOptions.rescan === undefined ? undefined : !cmdOptions.rescan,
              debugResolution: cmdOptions.debugResolution,
              concurrency: cmdOptions.concurrency,
              cache: cmdOptions.cache,
              maxBytes: cmdOptions.maxBytes,
              logLevel: logLevel(),
              configPath: resolveConfigPath(cmdOptions.config, env),
            }),
            warn,
            log,
            ...progressTo(showScanProgress),
          })
          terminal.endProgress()
          switch (outcome.kind) {
            case "single":
            case "file":
            case "glob":
              if (outcome.writtenTo === null) {
                out(outcome.markdown)
                if (!outcome.markdown.endsWith("\n")) out("\n")
              } else {
                out(`→ ${outcome.writtenTo}\n`)
              }
              break
            case "ambiguous":
              out(
                candidateListing(
                  argument,
                  outcome.candidates.map((candidate) => candidate.id),
                ),
              )
              break
            case "not-found":
              terminal.say(`No matches for "${argument}".`, "error")
              if (outcome.coverage !== null) warn(coverageLine(outcome.coverage))
              break
            case "unnameable":
              terminal.say(
                `Cannot answer "${argument}": no IR can name this file. "${outcome.unnameablePrefix}" ${UNNAMEABLE_BECAUSE[outcome.reason]}, so nothing Aburi writes can refer to it. Rename it.`,
                "error",
              )
              break
            case "unknown": {
              const trailer =
                outcome.namedBy === "id"
                  ? ", the file that id names, so it cannot say whether that Symbol exists."
                  : ", so it cannot say what that file declares."
              terminal.say(
                `Cannot answer "${argument}": this IR never analysed ${outcome.skipped.path} (${outcome.skipped.reason})${trailer}`,
                "error",
              )
              break
            }
            default:
              return assertNever(outcome, "explain outcome")
          }
          return outcome.exitCode
        })(),
    )

  program
    .command("serve")
    .description("Run a language server for editors")
    .option("--stdio", "speak the protocol on stdin and stdout, as the server always does")
    .option(
      "--base <ref>",
      "the revision the working tree is compared with (default: HEAD)",
      parseRef,
    )
    .option(
      "--concurrency <n>",
      "parser workers each scan extracts files on (default: one fewer than the processors; 1: none)",
      parseConcurrency,
    )
    .option("--no-cache", "the scans neither read nor write the extraction cache")
    .option("--config <path>", "config file path", parsePath)
    .option("--lsp", "enable optional LSP enrichment (overrides config lsp.enabled=true)")
    .option("--no-lsp", "disable LSP enrichment (overrides config lsp.enabled=false)")
    .action(
      (cmdOptions: {
        base?: string
        concurrency?: number
        cache?: boolean
        config?: string
        lsp?: boolean
      }) =>
        runCommand(async () => {
          // Only the process's own stdout is shared with code the server does not control.
          const reserved =
            stdout === process.stdout ? reserveStdout(process.stdout, process.stderr) : null
          try {
            return await runServe({
              cwd,
              input: options.stdin ?? process.stdin,
              output: reserved?.protocol ?? stdout,
              ...definedOnly({
                base: cmdOptions.base,
                concurrency: cmdOptions.concurrency,
                cache: cmdOptions.cache,
                lsp: cmdOptions.lsp,
                logLevel: logLevel(),
                configPath: resolveConfigPath(cmdOptions.config, env),
              }),
              log,
              warn,
              version,
            })
          } finally {
            reserved?.release()
          }
        })(),
    )

  const vocab = program
    .command("vocab")
    .description("List the extension vocabulary and owners")
    .option("--json", "write JSON to stdout instead of a table")
    .option("--config <path>", "config file path", parsePath)
  const runVocabQuery = (query: VocabQuery) =>
    runCommand(async () => {
      const cmdOptions = vocab.opts<{ json?: boolean; config?: string }>()
      const outcome = await runVocab({
        cwd,
        query,
        ...definedOnly({
          json: cmdOptions.json,
          configPath: resolveConfigPath(cmdOptions.config, env),
        }),
      })
      for (const line of outcome.warnings) warn(line)
      if (outcome.error !== undefined) terminal.say(outcome.error, "error")
      stdout.write(outcome.stdout)
      return outcome.exitCode
    })()
  const lists = [
    ["list", "the plugins, and every vocabulary they declare beside the core effect ids"],
    ["effects", "the core effect ids, and the effect ids and prefixes plugins declare"],
    ["extkinds", "the extKinds and extKind prefixes plugins declare"],
    ["plugins", "the loaded plugins, and the config entry that loaded each"],
  ] as const
  for (const [kind, description] of lists) {
    vocab
      .command(kind)
      .description(description)
      .action(() => runVocabQuery({ kind }))
  }
  vocab
    .command("who-owns")
    .description("what owns a value, in each vocabulary it is in (exit 1 when nothing does)")
    .argument("<value>", "an effect id, extKind, framework name or derivedBy value")
    .action((value: string) => runVocabQuery({ kind: "who-owns", value }))

  program
    .command("doctor")
    .description("Check the setup scan and diff depend on")
    .option("--json", "write JSON to stdout instead of one line per finding")
    .option("--config <path>", "config file path", parsePath)
    .action((cmdOptions: { json?: boolean; config?: string }) =>
      runCommand(async () => {
        const outcome = await runDoctor({
          cwd,
          ...definedOnly({
            json: cmdOptions.json,
            configPath: resolveConfigPath(cmdOptions.config, env),
            logLevel: logLevel(),
          }),
          log,
        })
        stdout.write(outcome.stdout)
        return outcome.exitCode
      })(),
    )

  for (const command of [program, ...program.commands]) refuseRepeatedValues(command)

  try {
    await program.parseAsync(options.argv, { from: "user" })
  } catch (error) {
    if (isCommanderError(error)) {
      // Commander exits 0 only once it has printed help or the version, however it was asked for.
      return error.exitCode === 0 ? EXIT.SUCCESS : EXIT.INPUT_ERROR
    }
    return failed(error)
  }
  return capturedExitCode
}

function optionsBeforeOperands(argv: readonly string[]): readonly string[] {
  const end = argv.indexOf("--")
  return end === -1 ? argv : argv.slice(0, end)
}

/** The census lines of a scan, its changes under `watch --diff`, and what it wrote. */
function scanLines(report: ScanReport, diff: WatchedDiff | null, quiet: boolean): string {
  const unnameable = report.unrepresentableFiles.length
  const lines = [
    `${report.keptSymbols} kept · ${report.droppedSymbols} dropped · ${report.totalFiles} files` +
      `${unnameable === 0 ? "" : ` · ${unnameable} unnameable`}`,
    report.callResolutionLine,
  ]
  if (diff !== null) lines.push(diff.summaryLine)
  if (!quiet) {
    for (const path of [
      report.irPath,
      report.workspaceMdPath,
      report.graphPath,
      diff?.diffMdPath ?? null,
    ]) {
      if (path !== null) lines.push(`→ ${path}`)
    }
  }
  return lines.map((line) => `${line}\n`).join("")
}

function languagesLine({ detectedLanguages, defaultedLanguages }: InitReport): string {
  const listed = detectedLanguages.join(", ") || "—"
  if (defaultedLanguages.length === 0) return listed
  return defaultedLanguages.length === detectedLanguages.length
    ? `${listed} (none detected; the default)`
    : `${listed} (${defaultedLanguages.join(", ")} not detected; the default of a component without source)`
}

const NAMED_CHANGES = 5

function describeChange(paths: readonly string[]): string {
  const named = paths.slice(0, NAMED_CHANGES).join(", ")
  const more = paths.length > NAMED_CHANGES ? ` and ${paths.length - NAMED_CHANGES} more` : ""
  return `↻ ${paths.length} file(s) changed: ${named}${more}`
}

function withoutFinalNewline(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text
}

function coverageLine(doubt: CoverageDoubt): string {
  if (doubt.kind === "named-losses") {
    return `⚠ This IR names ${doubt.files.length} file(s) the scan never analysed in stats.skippedFiles, so a match may be in one of them.`
  }
  return `⚠ This IR reports ${doubt.fileCount} file(s) it did not parse but predates stats.skippedFiles, so it cannot name them; a match may be in one of them. Re-run \`aburi scan\` to record the list.`
}

function isCommanderError(
  value: unknown,
): value is { code: string; message: string; exitCode: number } {
  return (
    errorCode(value)?.startsWith("commander.") === true &&
    typeof (value as { exitCode?: unknown }).exitCode === "number"
  )
}

function handleError(error: unknown, terminal: Terminal, debug: boolean): ExitCode {
  terminal.endProgress()
  // Said before the exit code is worked out, so that a fault there cannot swallow the message.
  terminal.say(error instanceof Error ? error.message : String(error), "error")
  const exitCode = exitCodeOf(error)
  // An exit-2 error is the invocation's: its message is the whole story.
  if (debug && exitCode !== EXIT.INPUT_ERROR) {
    const trace = stackTrace(error)
    if (trace !== null) terminal.say(trace, "muted")
  }
  return exitCode
}

function exitCodeOf(error: unknown): ExitCode {
  if (error instanceof FailOnParseError) return EXIT.INPUT_ERROR
  if (!(error instanceof CliError)) return EXIT.RUNTIME
  switch (error.code) {
    case "input-error":
    case "config-error":
      return EXIT.INPUT_ERROR
    case "runtime-error":
      return EXIT.RUNTIME
    case "plugin-error":
      return EXIT.GATE
    default:
      return assertNever(error.code, "CliError code")
  }
}

/** The frames of `error`'s stack, then each cause's under a `caused by:` line. */
function stackTrace(error: unknown): string | null {
  const lines: string[] = []
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current !== undefined && !seen.has(current)) {
    seen.add(current)
    if (current !== error) {
      lines.push(
        `caused by: ${current instanceof Error ? `${current.name}: ${current.message}` : String(current)}`,
      )
    }
    if (!(current instanceof Error)) break
    lines.push(...(current.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)))
    current = current.cause
  }
  return lines.length === 0 ? null : lines.join("\n")
}
