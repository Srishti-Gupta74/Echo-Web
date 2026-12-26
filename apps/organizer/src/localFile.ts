export async function localText(file: Blob, limit: number) {
  if (!file.size || file.size > limit) throw Error();
  return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
}
