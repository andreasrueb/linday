/**
 * `derive`, remembering its last arguments and result: called again with the
 * same arguments (each `===` the last), it returns the result it gave then.
 * For what a view or `update` derives from query results on every render,
 * whose values stay the same object until the query reads anew.
 */
export const memoLast = <Args extends ReadonlyArray<unknown>, A>(derive: (...args: Args) => A) => {
  let last: { readonly args: Args; readonly result: A } | undefined;
  return (...args: Args): A => {
    if (last !== undefined && last.args.length === args.length && last.args.every((arg, i) => arg === args[i])) {
      return last.result;
    }
    const result = derive(...args);
    last = { args, result };
    return result;
  };
};
