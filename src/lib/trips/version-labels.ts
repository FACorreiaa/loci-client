/** What wrote a saved version, in the words the history list shows. */
export function versionSourceLabel(source: string): string {
  switch (source) {
    case "editor":
      return "Edited";
    case "note":
      return "Note";
    case "rename":
      return "Renamed";
    case "restore":
      return "Restored";
    case "chat":
      return "Lugarly";
    default:
      return "Saved";
  }
}
