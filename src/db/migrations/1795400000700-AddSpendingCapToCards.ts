import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class AddSpendingCapToCards1795400000700 implements MigrationInterface {

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn("cards", new TableColumn({
            name: "spending_cap",
            type: "numeric",
            precision: 12,
            scale: 2,
            isNullable: true,
        }));
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn("cards", "spending_cap");
    }

}
