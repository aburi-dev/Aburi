import type { GetServerSideProps } from "next"
import { findInvoice } from "../../lib/db"
import { getSession } from "../../lib/session"

type Props = { invoice: { id: string; totalCents: number } }

export default function InvoicePage({ invoice }: Props) {
  return (
    <main>
      <h1>Invoice {invoice.id}</h1>
      <p>{(invoice.totalCents / 100).toFixed(2)}</p>
    </main>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ req, params }) => {
  const session = await getSession(req)
  if (session === null) {
    return { redirect: { destination: "/login", permanent: false } }
  }
  const invoice = await findInvoice(String(params?.id), session.user.customerId)
  if (invoice === null) return { notFound: true }
  return { props: { invoice } }
}
