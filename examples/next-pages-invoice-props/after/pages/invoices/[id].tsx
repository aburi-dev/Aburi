import type { GetServerSideProps } from "next"
import { findInvoice, markViewed } from "../../lib/db"

type Props = { invoice: { id: string; totalCents: number } }

export default function InvoicePage({ invoice }: Props) {
  return (
    <main>
      <h1>Invoice {invoice.id}</h1>
      <p>{(invoice.totalCents / 100).toFixed(2)}</p>
    </main>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ params }) => {
  const invoice = await findInvoice(String(params?.id))
  if (invoice === null) return { notFound: true }
  await markViewed(invoice.id)
  return { props: { invoice } }
}
