export function appendTo<K, V>(table: Map<K, V[]>, key: K, value: V): void {
  const values = table.get(key)
  if (values === undefined) table.set(key, [value])
  else values.push(value)
}
