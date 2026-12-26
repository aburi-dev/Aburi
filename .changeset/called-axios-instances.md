---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/effects-axios": minor
---

**effects-axios** records a call of an axios instance as the request its config asks for: `api({ url, method })` beside `const api = axios.create()`, beside an import of a module that makes `api`, as in `request({ url: "/login", method: "post" })` over a shared `utils/request`, and `this.api(config)` on a field declared as `AxiosInstance`. It records requests through the instance NestJS's `HttpService` hands on too, `this.http.axiosRef.get("/cats")` and `this.http.axiosRef(config)`. A stored IR reports these as effects added once, on the Symbols that make the calls and on their callers.

`CallCandidate` gains `calleeType` and `calleeCall`, optional and set by lang-typescript: the type a called name or field is declared with, and the call whose result is called. `ImportEdge.values` holds what an imported name holds for a call of the name itself, not only for one through its members.
