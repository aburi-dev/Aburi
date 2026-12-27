import { MongoClient } from "mongodb"

const cluster = new MongoClient("mongodb://localhost")

export const products = cluster.db("shop").collection("products")
