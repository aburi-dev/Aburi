import { langPythonPlugin } from "@aburi/lang-python"
import { classificationGrowth } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { djangoFrameworkPlugin } from "../src/index"

const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n")

describe("a module of many views", () => {
  it.each([
    [
      "patterns",
      (count: number) =>
        `from django.urls import path\nurlpatterns = [\n${lines(
          count,
          (i) => `    path("r${i}/<int:pk>/", login_required(views.r${i})),`,
        )}\n]\n`,
    ],
    [
      "functions",
      (count: number) =>
        `from rest_framework.decorators import api_view\n${lines(
          count,
          (i) => `@api_view(["GET"])\n@login_required\ndef r${i}(request):\n    return ${i}`,
        )}\n`,
    ],
    [
      "class views",
      (count: number) =>
        `from django.views import View\n${lines(
          count,
          (i) => `class V${i}(View):\n    def get(self, request):\n        return ${i}`,
        )}\n`,
    ],
    [
      "actions of one viewset",
      (count: number) =>
        `from rest_framework import viewsets\nfrom rest_framework.decorators import action\nclass V(viewsets.ViewSet):\n    permission_classes = [IsAdminUser]\n${lines(
          count,
          (i) => `    @action(detail=True)\n    def a${i}(self, request, pk):\n        return ${i}`,
        )}\n`,
    ],
    [
      "registered viewsets",
      (count: number) =>
        `from rest_framework.routers import DefaultRouter\nrouter = DefaultRouter()\n${lines(
          count,
          (i) => `router.register("r${i}", views.V${i})`,
        )}\n`,
    ],
  ])("reads nodes in proportion to its %s", async (_, module) => {
    const growth = await classificationGrowth(
      langPythonPlugin,
      djangoFrameworkPlugin,
      "views.py",
      module,
    )

    expect(growth).toBeLessThan(2)
  })
})
