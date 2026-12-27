import { describe, expect, it } from "vitest"
import { readStatement, readStatementArgument, readStatementMember } from "../src/statements"

describe("readStatement", () => {
  it.each([
    ["a select", ["select * from person"], "db.read"],
    ["a keyword in any case, after whitespace", ["\n  SELECT 1"], "db.read"],
    ["a select in parentheses", ["(select 1) union (select 2)"], "db.read"],
    ["a select after comments", ["-- the count\n/* all */ select count(*) from person"], "db.read"],
    ["values", ["values (1), (2)"], "db.read"],
    ["a select ending in a semicolon and a comment", ["select 1; -- done"], "db.read"],
    ["an insert", ["insert into person (name) values ('a')"], "db.write"],
    [
      "an update around a substitution",
      ["update person set name = ", " where id = ", ""],
      "db.write",
    ],
    ["a delete", ["delete from person"], "db.write"],
    ["a merge", ["merge into person using pet on true when matched then delete"], "db.write"],
    ["a replace", ["replace into person values (1)"], "db.write"],
    ["a truncate", ["truncate person"], "db.write"],
    ["a create", ["create table person (id serial)"], "db.migration"],
    ["an alter", ["alter table person add column age int"], "db.migration"],
    ["a drop", ["drop table person"], "db.migration"],
    ["a begin", ["begin"], "db.transaction"],
    ["a start transaction", ["START TRANSACTION"], "db.transaction"],
    ["a begin in capitals, ended", ["BEGIN;"], "db.transaction"],
    ["a commit", ["commit"], "none"],
    ["a rollback", ["rollback"], "none"],
    ["an insert whose string holds a semicolon", ["insert into log values ('a;b')"], "db.write"],
    [
      "an insert whose string doubles a quote",
      ["insert into log values ('it''s; done')"],
      "db.write",
    ],
    ["a select whose string says into", ["select * from person where a = 'into'"], "db.read"],
    ["a select of a quoted identifier", ['select "into" from person'], "db.read"],
    ["a select with a positional parameter", ["select * from person where id = $1"], "db.read"],
    ["a select whose comment holds a semicolon", ["select 1 /* ; */ from person"], "db.read"],
    ["a select whose line comment says into", ["select a -- into\nfrom person"], "db.read"],
    [
      "a function whose dollar-quoted body holds semicolons",
      [
        "create function touch() returns trigger as $$ begin new.updated = now(); return new; end; $$ language plpgsql",
      ],
      "db.migration",
    ],
    [
      "a function whose body a named dollar quote holds",
      ["create function one() returns int as $body$ select 1; $body$ language sql"],
      "db.migration",
    ],
  ])("reads %s", (_label, pieces, effect) => {
    expect(readStatement(pieces)).toMatchObject({ effect })
  })

  it.each([
    ["an empty statement", [""]],
    ["only a comment", ["-- nothing"]],
    ["a comment that never closes", ["/* select 1"]],
    ["a statement a substitution opens", ["", " select 1"]],
    ["a second statement", ["select 1; delete from person"]],
    ["a second statement after a substitution", ["select ", "; drop table person"]],
    [
      "a CTE, which can write",
      ["with gone as (delete from person returning *) select * from gone"],
    ],
    ["an explain, which can run what it explains", ["explain analyze delete from person"]],
    ["a select into a table", ["select * into archive from person"]],
    ["a procedure call", ["call purge()"]],
    ["a start that opens no transaction", ["start replica"]],
    ["a keyword no statement opens with", ["vacuum person"]],
    ["a second statement after a string", ["select 'a'; delete from person"]],
    ["a string that never closes", ["select 'a; delete from person"]],
    ["a dollar quote that never closes", ["create function f() as $$ begin; end;"]],
    [
      "a backslash inside a string, which MySQL reads as an escape",
      ["select 'a\\'' ; delete from person; select 'b\\''"],
    ],
    ["a quoted string after a semicolon", ["select 1; 'x'"]],
    [
      "a second statement between names that end in a dollar sign",
      ["select a$$ from t; delete from person; select b$$ from t"],
    ],
    [
      "two minus signs with no space, which MySQL reads as arithmetic",
      ["select 1--1; delete from person"],
    ],
    [
      "a comment inside a comment, which Postgres nests and MySQL does not",
      ["/* /* */ select 1 */ delete from person"],
    ],
    ["a MySQL comment, which runs what it holds", ["select 1; /*! delete from person */"]],
    ["a key that starts as a statement does", ["update:42"]],
    ["a path that starts as one does", ["begin.at"]],
    ["a pattern that starts as one does", ["select*"]],
    ["a keyword no statement is alone", ["table"]],
  ])("does not read %s", (_label, pieces) => {
    expect(readStatement(pieces)).toBeNull()
  })

  it.each([
    ["the keyword alone", ["DELETE FROM person"], ["delete"]],
    [
      "each clause as often as it is written, in lower case",
      ["SELECT a FROM (SELECT a FROM pet WHERE b) p JOIN q ON c WHERE id = ", " LIMIT 1"],
      ["select", "where", "join", "where", "limit"],
    ],
    [
      "none inside a quote or a comment, or in a longer or a qualified name",
      ["select t.limit, where_from from person /* where */ where note = 'limit' "],
      ["select", "where"],
    ],
    ["the keyword of a transaction", ["start transaction"], ["start"]],
    ["a substitution where a clause can stand", ["delete from users ", ""], ["delete", "*"]],
    [
      "one written against the word before it, and one after another",
      ["delete from users", "", " returning id"],
      ["delete", "returning", "*", "*"],
    ],
    [
      "one that is a whole condition",
      ["delete from users where ", " and (not ", ") or ", ""],
      ["delete", "where", "*", "*", "*"],
    ],
    [
      "no substitution that is one side of a condition",
      ["select 1 from a join b on ", " = ", " where ", ".id in (", ") and ", " is null"],
      ["join", "select", "where"],
    ],
    [
      "no value, name or list of either",
      ["select ", " from ", ", ", " where a = ", " and b like ", " order by ", " limit ", ""],
      ["limit", "select", "where"],
    ],
    [
      "no part of a name or a placeholder",
      ["select * from logs_", " where id = $", " and org = ", "::uuid"],
      ["select", "where"],
    ],
  ])("lists %s", (_label, pieces, clauses) => {
    expect([...(readStatement(pieces)?.clauses ?? [])].sort()).toEqual([...clauses].sort())
  })
})

describe("readStatementMember", () => {
  const read = (object: Record<string, string | null>, templates: Record<string, string[]> = {}) =>
    readStatementMember({ objectArgs: [object], objectTemplateArgs: [templates] }, 0, [
      "text",
      "sql",
    ])

  it.each([
    ["a string", read({ text: "delete from person" })],
    ["a template", read({ text: null }, { text: ["delete from person where id = ", ""] })],
    ["the first of the names that spells one", read({ text: null, sql: "delete from person" })],
  ])("reads %s", (_label, statement) => {
    expect(statement).toMatchObject({ effect: "db.write" })
  })

  it.each([
    ["an object that spells no text", read({ text: null })],
    ["a member of another name", read({ query: "select 1" })],
    ["an argument that is no object", readStatementMember({}, 0, ["text"])],
  ])("does not read %s", (_label, statement) => {
    expect(statement).toBeNull()
  })
})

describe("readStatementArgument", () => {
  const builds = (callee: string) => callee === "sql"

  it.each([
    ["a string", { literalArgs: [null, "delete from person"] }],
    [
      "a template",
      { literalArgs: [null, null], templateArgs: [null, ["delete from person where id = ", ""]] },
    ],
    [
      "a text its name holds",
      { literalArgs: [null, null], heldTextArgs: [null, ["delete from person where id = ", ""]] },
    ],
    [
      "what a call that builds a statement is handed",
      {
        literalArgs: [null, null],
        textCallArgs: [null, { target: "sql", literalArgs: ["delete from person"] }],
      },
    ],
  ])("reads %s", (_label, call) => {
    expect(readStatementArgument(call, 1, builds)).toMatchObject({ effect: "db.write" })
  })

  it.each([
    ["an argument that spells no text", { literalArgs: [null, null] }],
    ["an argument the call does not have", { literalArgs: ["select 1"] }],
    [
      "what another call is handed",
      {
        literalArgs: [null, null],
        textCallArgs: [null, { target: "format", literalArgs: ["select 1"] }],
      },
    ],
  ])("does not read %s", (_label, call) => {
    expect(readStatementArgument(call, 1, builds)).toBeNull()
  })
})
