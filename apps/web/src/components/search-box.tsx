/** A plain GET form: works without JavaScript. */
export function SearchBox({ initial = "", id = "q" }: { initial?: string; id?: string }) {
  return (
    <form action="/search" method="get" role="search" className="flex w-full max-w-2xl gap-2">
      <label className="sr-only" htmlFor={id}>Search wallet or token</label>
      <input id={id} name="q" defaultValue={initial} maxLength={100} required autoComplete="off" spellCheck={false} className="input" placeholder="Search: wallet address, token address or name" />
      <button type="submit" className="btn btn-primary">Search</button>
    </form>
  );
}
