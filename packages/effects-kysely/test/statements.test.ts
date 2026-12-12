import { describe, expect, it } from "vitest"
import { statementEffectOf } from "../src/index"

describe("statementEffectOf", () => {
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
    ["a commit", ["commit"], "none"],
    ["a rollback", ["rollback"], "none"],
  ])("reads %s", (_label, pieces, effect) => {
    expect(statementEffectOf(pieces)).toBe(effect)
  })

  it.each([
    ["an empty statement", [""]],
    ["only a comment", ["-- nothing"]],
    ["a comment that never closes", ["/* select 1"]],
    ["a statement a substitution opens", ["", " from person"]],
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
  ])("does not read %s", (_label, pieces) => {
    expect(statementEffectOf(pieces)).toBeNull()
  })
})
