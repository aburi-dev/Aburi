import type { ServedAt } from "@aburi/python-support"

/** What REST framework's routers serve each action of a viewset as, `{pk}` standing for its lookup. */
export const ACTIONS: ReadonlyMap<string, ServedAt> = new Map([
  ["list", { method: "GET", path: "/" }],
  ["create", { method: "POST", path: "/" }],
  ["retrieve", { method: "GET", path: "/{pk}" }],
  ["update", { method: "PUT", path: "/{pk}" }],
  ["partial_update", { method: "PATCH", path: "/{pk}" }],
  ["destroy", { method: "DELETE", path: "/{pk}" }],
])

const READ = ["get"]
const FORM = ["get", "post", "put"]
const PAGE = ["get", "post"]

/** The methods each class view of Django and REST framework answers itself. */
const VIEW_METHODS: ReadonlyMap<string, readonly string[]> = new Map([
  ["View", []],
  ["TemplateView", READ],
  ["RedirectView", ["get", "head", "post", "options", "delete", "put", "patch"]],
  ["ListView", READ],
  ["DetailView", READ],
  ["ArchiveIndexView", READ],
  ["YearArchiveView", READ],
  ["MonthArchiveView", READ],
  ["WeekArchiveView", READ],
  ["DayArchiveView", READ],
  ["TodayArchiveView", READ],
  ["DateDetailView", READ],
  ["FormView", FORM],
  ["CreateView", FORM],
  ["UpdateView", FORM],
  ["DeleteView", ["get", "post", "delete"]],
  ["LoginView", PAGE],
  ["LogoutView", ["post"]],
  ["PasswordChangeView", PAGE],
  ["PasswordChangeDoneView", READ],
  ["PasswordResetView", PAGE],
  ["PasswordResetDoneView", READ],
  ["PasswordResetConfirmView", PAGE],
  ["PasswordResetCompleteView", READ],
  ["APIView", []],
  ["GenericAPIView", []],
  ["CreateAPIView", ["post"]],
  ["ListAPIView", READ],
  ["RetrieveAPIView", READ],
  ["DestroyAPIView", ["delete"]],
  ["UpdateAPIView", ["put", "patch"]],
  ["ListCreateAPIView", ["get", "post"]],
  ["RetrieveUpdateAPIView", ["get", "put", "patch"]],
  ["RetrieveDestroyAPIView", ["get", "delete"]],
  ["RetrieveUpdateDestroyAPIView", ["get", "put", "patch", "delete"]],
])

const READ_ACTIONS = ["list", "retrieve"]

/** The actions each class of REST framework that makes up a viewset gives it. */
const VIEWSET_ACTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["ViewSet", []],
  ["GenericViewSet", []],
  ["ViewSetMixin", []],
  ["ReadOnlyModelViewSet", READ_ACTIONS],
  ["ModelViewSet", [...ACTIONS.keys()]],
])

const MIXIN_ACTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["ListModelMixin", ["list"]],
  ["CreateModelMixin", ["create"]],
  ["RetrieveModelMixin", ["retrieve"]],
  ["UpdateModelMixin", ["update", "partial_update"]],
  ["DestroyModelMixin", ["destroy"]],
])

/** The methods, upper-cased, a class of Django's or REST framework's answers; none for one unknown. */
export function methodsProvided(name: string): readonly string[] {
  return (VIEW_METHODS.get(name) ?? []).map((method) => method.toUpperCase())
}

/** A class view's bases, read: which names it one, and what they answer themselves. */
export interface KnownBases {
  readonly role: "view" | "viewset"
  readonly evidence: string
  readonly provided: ReadonlyMap<string, readonly ServedAt[]>
}

/** What a class is by the names of what it inherits from Django and REST framework. */
export function knownBases(inherited: readonly string[]): KnownBases | null {
  const viewset = inherited.find((name) => VIEWSET_ACTIONS.has(name))
  if (viewset !== undefined) {
    const actions = inherited.flatMap(
      (name) => VIEWSET_ACTIONS.get(name) ?? MIXIN_ACTIONS.get(name) ?? [],
    )
    return {
      role: "viewset",
      evidence: viewset,
      provided: new Map(
        actions.flatMap((action) => {
          const served = ACTIONS.get(action)
          return served === undefined ? [] : [[action, [served]] as const]
        }),
      ),
    }
  }
  const view = inherited.find((name) => VIEW_METHODS.has(name))
  if (view === undefined) return null
  const methods = inherited.flatMap((name) => VIEW_METHODS.get(name) ?? [])
  return {
    role: "view",
    evidence: view,
    provided: new Map(
      methods.map((method) => [method, [{ method: method.toUpperCase(), path: "/" }]] as const),
    ),
  }
}
