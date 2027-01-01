declare module '@localSearchIndex' {
  const index: { root(): Promise<{ default: string }> }
  export default index
}
