/** No CommitteeTerm is marked active. Routes answer it with a 409. */
export class NoActiveTermError extends Error {
  constructor() {
    super('No active committee term. Create one in Admin > Terms first.');
    this.name = 'NoActiveTermError';
    // The package compiles to ES5, where extending Error loses the prototype
    // and `instanceof` fails without this.
    Object.setPrototypeOf(this, NoActiveTermError.prototype);
  }
}
