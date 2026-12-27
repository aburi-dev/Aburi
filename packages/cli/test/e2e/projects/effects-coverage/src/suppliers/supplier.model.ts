import { Model, Sequelize } from "sequelize"

const sequelize = new Sequelize("postgres://localhost/suppliers")

export class Supplier extends Model {
  declare rating: number
}

Supplier.init({}, { sequelize, tableName: "suppliers" })
