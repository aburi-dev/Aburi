# The "validate inputs" step. Each value is matched whole: `grep` reads line by line, so a value of
# several lines would pass on any one of them and carry the rest into `$GITHUB_OUTPUT`.
set -euo pipefail

refuse() {
  echo "cli-exit-code=2" >> "$GITHUB_OUTPUT"
  echo "::error::$1" >&2
  exit 2
}
if [ "$COMMENT" = "true" ] && [ "$FORMAT" = "json" ]; then
  refuse "comment=true requires format to include markdown; got format=json."
fi
case "$FORMAT" in
  json|md|both) : ;;
  *) refuse "format must be one of: json | md | both (got '$FORMAT')." ;;
esac
case "$CLI" in
  dlx|workspace) : ;;
  *) refuse "cli must be one of: dlx | workspace (got '$CLI')." ;;
esac
case "$COMMENT" in
  true|false) : ;;
  *) refuse "comment must be true or false (got '$COMMENT')." ;;
esac
case "$SOURCE_LINKS" in
  true|false) : ;;
  *) refuse "source-links must be true or false (got '$SOURCE_LINKS')." ;;
esac
case "$ANNOTATIONS" in
  none|check|review) : ;;
  *) refuse "annotations must be one of: none | check | review (got '$ANNOTATIONS')." ;;
esac
case "$POST_ANNOTATIONS" in
  true|false) : ;;
  *) refuse "post-annotations must be true or false (got '$POST_ANNOTATIONS')." ;;
esac
if [ -n "$MAX_BYTES" ] && ! [[ $MAX_BYTES =~ ^(0|[1-9][0-9]*)$ ]]; then
  refuse "max-bytes must be a non-negative integer, or empty (got '$MAX_BYTES')."
fi
if [ -n "$PR_NUMBER" ] && ! [[ $PR_NUMBER =~ ^[1-9][0-9]*$ ]]; then
  refuse "pr-number must be a positive integer, or empty (got '$PR_NUMBER')."
fi
if [ -z "$OUTPUT_DIR" ]; then
  refuse "output-dir must not be empty."
fi
case "$OUTPUT_DIR" in
  *$'\n'*|*$'\r'*) refuse "output-dir must not hold a line break." ;;
esac
if [ "$CLI" = "dlx" ]; then
  case "$PNPM_VERSION" in
    *$'\n'*|*$'\r'*) refuse "pnpm-version must not hold a line break." ;;
  esac
fi
