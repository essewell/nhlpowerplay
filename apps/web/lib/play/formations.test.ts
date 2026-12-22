import { test } from "node:test";
import assert from "node:assert/strict";
import { PP_FORMATIONS } from "@powerplay/engine/constants.ts";
import { DEFAULT_FORMATION, formationLabel, isFormationName } from "./formations.ts";

test("every engine formation has a name of its own here, the default included", () => {
  const names = Object.keys(PP_FORMATIONS);
  assert.ok(names.every(isFormationName));
  assert.equal(new Set(names.map(formationLabel)).size, names.length);
  assert.ok(names.includes(DEFAULT_FORMATION));
  assert.equal(formationLabel("one_three_one"), "1-3-1");
});

test("anything else is not a formation and has no label", () => {
  for (const bad of ["box", "", "toString", undefined, null, 5]) assert.equal(isFormationName(bad), false, String(bad));
  assert.equal(formationLabel("box"), null);
});
