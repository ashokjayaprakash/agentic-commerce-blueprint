import QuoteForm, { type QuoteItem } from "./quote-form"

export const dynamic = "force-dynamic"

const BACKEND = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL ?? "http://localhost:9000"

type Request = {
  store: string
  distributor: { name: string; terms: string }
  open: boolean
  submitted: boolean
  items: QuoteItem[]
  tomorrow: string
}

// Distributor A's phone page: no login, the token in the URL is the credential (TRD 9.3).
export default async function DistributorPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const res = await fetch(`${BACKEND}/distributors/a/quotes/${encodeURIComponent(token)}`, { cache: "no-store" }).catch(() => null)
  const data = res?.ok ? ((await res.json()) as Request) : null
  return (
    <div className="mx-auto min-h-screen max-w-md bg-white p-4">
      {!data ? (
        <p className="mt-10 text-center text-gray-600">This quote request was not found.</p>
      ) : (
        <>
          <h1 className="text-xl font-semibold">{data.store} needs:</h1>
          <p className="mb-4 text-sm text-gray-600">
            For {data.distributor.name} ({data.distributor.terms})
          </p>
          {data.open ? (
            <QuoteForm token={token} items={data.items} defaultDate={data.tomorrow} />
          ) : (
            <p className="rounded bg-gray-100 p-4 text-gray-700">
              {data.submitted ? "Your quote was sent. Thank you!" : "This quote request is closed."}
            </p>
          )}
        </>
      )}
    </div>
  )
}
