---
"@aburi/framework-express": minor
"@aburi/lang-typescript": minor
---

`options` and `head` are route methods: `app.options("/users/:id", cors())` and `app.head(…)` are
`framework:express:route`, and a chain ending in either (`app.route(p).get(…).options(cors())`) is
a call Symbol, as one ending in `.get` is, rather than calls on `<module>`. The language plugin
promotes a module-level `x.options(…)` or `x.head(…)` statement by its method name alone, as it
does `x.delete(…)`, so a non-Express one (`yargs.options({…})`, `$.head("x")`) is a call Symbol
too, and its calls move off `<module>` to that Symbol's id.

A `use` handed a call (`app.use(cors())`, `app.use(express.json())`,
`app.use("/static", express.static("public"))`) is `framework:express:middleware` at `medium`,
and its `middleware` names that call (`cors()`).

A mount is `high` only when the file imports Express and the module binds the name it hands over
to a `Router()` / `express.Router()` of its own, or hands over that call itself. Any other name is
a mount at `medium`, so a mount of an imported Router (`import users from "./routes/users"` then
`app.use("/users", users)`) drops from `high` to `medium`; a `require(…)` is a mount at `medium`
as well. A name the module declares as a function, or binds to an arrow or a function expression,
is middleware at `medium`. `UseArgumentShape.mounted` (`MountedArgument`), the name or call a
`(path, x)` use hands over, replaces `secondArgIsIdentifier`.
