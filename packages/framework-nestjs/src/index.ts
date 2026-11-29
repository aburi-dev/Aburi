export {
  classifyClassDecorator,
  classifyNestjsSymbol,
  isMethodBoundaryDecorator,
  NESTJS_CLASS_DECORATORS,
  NESTJS_DECORATOR_PACKAGES,
  NESTJS_GRAPHQL_OPERATION_DECORATORS,
  NESTJS_HANDLER_DECORATORS,
  NESTJS_HANDLER_HOST_ROLES,
  NESTJS_HTTP_METHOD_DECORATORS,
  NESTJS_PATTERN_DECORATORS,
  NESTJS_TRIGGER_DECORATORS,
  type NestjsClassDecorator,
  type NestjsClassRole,
} from "./classify"
export {
  type ImportedBindings,
  isNestjsModule,
  type ResolvedDecoratorName,
  readImportedNames,
  resolveDecoratorName,
} from "./imports"
export {
  FRAMEWORK_NESTJS_PLUGIN_NAME,
  frameworkNestjsManifest,
  NESTJS_DERIVED_BY_PREFIX,
} from "./manifest"
export { NestjsFrameworkPlugin, nestjsFrameworkPlugin } from "./plugin"
