import { langPythonPlugin } from "@aburi/lang-python"
import { classificationGrowth } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { flaskFrameworkPlugin } from "../src/index"

const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n")

describe("a module of many views", () => {
  it.each([
    [
      "functions",
      (count: number) =>
        `from flask import Flask\napp = Flask(__name__)\n${lines(
          count,
          (i) => `@app.route("/r${i}/<id>")\n@login_required\ndef r${i}(id):\n    return ${i}`,
        )}\n`,
    ],
    [
      "rules in one function",
      (count: number) =>
        `from flask import Flask\ndef create_app():\n    app = Flask(__name__)\n${lines(
          count,
          (i) => `    app.add_url_rule("/r${i}", view_func=views.r${i})`,
        )}\n    return app\n`,
    ],
    [
      "class views",
      (count: number) =>
        `from flask.views import MethodView\n${lines(
          count,
          (i) => `class V${i}(MethodView):\n    def get(self):\n        return ${i}`,
        )}\n`,
    ],
    [
      "methods of one class",
      (count: number) =>
        `from flask.views import MethodView\nclass V(MethodView):\n    decorators = [guard]\n${lines(
          count,
          (i) => `    def m${i}(self):\n        return ${i}`,
        )}\n`,
    ],
  ])("reads nodes in proportion to its %s", async (_, module) => {
    const growth = await classificationGrowth(
      langPythonPlugin,
      flaskFrameworkPlugin,
      "views.py",
      module,
    )

    expect(growth).toBeLessThan(2)
  })
})
