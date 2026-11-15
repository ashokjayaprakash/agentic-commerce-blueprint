type Cell = { title: string; body: string }

const ValueStrip = ({
  shipping,
  returns,
}: {
  shipping: string | null
  returns: string | null
}) => {
  const cells: Cell[] = [
    ...(returns ? [{ title: "Free exchanges", body: returns }] : []),
    ...(shipping ? [{ title: "Shipping", body: shipping }] : []),
    {
      title: "Track every order",
      body: "From the assistant or your account",
    },
    { title: "Agent-ready", body: "Your personal agent can shop here" },
  ]

  return (
    <section className="content-container py-8" data-testid="value-strip">
      <ul className="grid grid-cols-2 divide-x divide-brand-line border-y border-brand-line small:grid-cols-4">
        {cells.map((cell) => (
          <li key={cell.title} className="px-4 py-5">
            <p className="text-sm font-semibold text-brand-ink">{cell.title}</p>
            <p className="mt-1 text-sm text-brand-ink2">{cell.body}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default ValueStrip
