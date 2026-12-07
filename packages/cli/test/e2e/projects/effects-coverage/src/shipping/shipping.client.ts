import { HttpService } from "@nestjs/axios"
import { Injectable } from "@nestjs/common"
import { firstValueFrom } from "rxjs"
import { carrier } from "./carrier"

@Injectable()
export class ShippingClient {
  constructor(private readonly http: HttpService) {}

  async quote(orderId: string) {
    return await firstValueFrom(this.http.post("https://rates.example.com/quotes", { orderId }))
  }

  async track(trackingId: string) {
    return await carrier.get(`/shipments/${trackingId}`)
  }
}
