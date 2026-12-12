// DSH 0.3 dropped `@deepseek-ai/dsh-util-file-drag`, but the released
// `dsh-client-ui-primitives` sources still import `DragFileName` from it.
// The fixture only needs the type to type-check, so declare it here.
declare module '@deepseek-ai/dsh-util-file-drag' {
  export type DragFileName = string & { readonly resourceAddress?: string }
}
