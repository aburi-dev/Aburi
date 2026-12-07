import axios from "axios"

export const carrier = axios.create({ baseURL: process.env.CARRIER_URL })
