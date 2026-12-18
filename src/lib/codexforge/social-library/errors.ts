const messages = {
  invalid_input: [400, "Check the library name, production and version."],
  not_found: [404, "That library version could not be found."],
  conflict: [409, "The production or library changed. Reopen the latest version and try again."],
  request_key_conflict: [409, "This save request already identifies a different version."],
  wrong_kind: [409, "A new version must use the same kind of asset."],
  same_production: [409, "Choose a different production to reuse this version."],
  capacity: [409, "The local asset library has reached its storage limit."],
  unavailable: [503, "The local asset library could not be verified or saved."],
} as const;

export class LibraryError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof messages) {
    super(messages[code][1]);
    this.status = messages[code][0];
  }
}
