import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose"
import { HydratedDocument } from "mongoose"

export type ReviewDocument = HydratedDocument<Review>

@Schema()
export class Review {
  @Prop() orderId: string
  @Prop() stars: number
}

export const ReviewSchema = SchemaFactory.createForClass(Review)
