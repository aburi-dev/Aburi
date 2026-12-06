import { Injectable } from "@nestjs/common"
import { InjectConnection, InjectModel } from "@nestjs/mongoose"
import { Connection, Model } from "mongoose"
import { Review } from "./review.schema"

@Injectable()
export class ReviewsService {
  constructor(
    @InjectModel(Review.name) private readonly reviews: Model<Review>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async post(orderId: string, stars: number) {
    const review = new this.reviews({ orderId, stars })
    return await review.save()
  }

  async forOrder(orderId: string) {
    return await this.reviews.find({ orderId }).sort({ stars: -1 }).exec()
  }

  async retract(orderId: string) {
    await this.connection.transaction(async (session) => {
      await this.reviews.deleteMany({ orderId }).session(session)
    })
  }
}
