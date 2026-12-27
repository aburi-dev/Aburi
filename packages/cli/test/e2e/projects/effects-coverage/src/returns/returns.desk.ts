import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { createClient } from "@supabase/supabase-js"
import { createTransport } from "nodemailer"
import { Server } from "socket.io"
import Stripe from "stripe"

const s3 = new S3Client({})
const stripe = new Stripe("sk_test_returns")
const supabase = createClient("https://returns.supabase.co", "anon")
const transporter = createTransport({ host: "smtp.example.com" })
const desk = new Server(3001)

export async function refund(returnId: string, charge: string, amount: number): Promise<void> {
  await stripe.refunds.create({ charge, amount }, { idempotencyKey: returnId })
  await supabase.from("returns").update({ refunded: true }).eq("id", returnId)
}

export async function sendLabel(returnId: string, label: Buffer, to: string): Promise<void> {
  await s3.send(new PutObjectCommand({ Bucket: "labels", Key: returnId, Body: label }))
  await transporter.sendMail({ to, subject: "Your return label" })
  desk.to(returnId).emit("labelled", { returnId })
}
