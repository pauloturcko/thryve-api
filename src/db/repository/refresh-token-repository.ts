import { LessThan, Repository } from "typeorm";
import { RefreshToken } from "../models/refresh-token";
import { appDataSource } from "../config/data-source";

export class RefreshTokenRepository {
    private repository: Repository<RefreshToken>

    constructor() {
        this.repository = appDataSource.getRepository(RefreshToken)
    }

    async create(data: {userId: number, tokenHash: string, expiresAt: Date}): Promise<RefreshToken> {
        return await this.repository.save(this.repository.create(data))
    }

    async loadByHash(tokenHash: string): Promise<RefreshToken | null> {
        return await this.repository.findOne({where: {tokenHash}})
    }

    async delete(id: number): Promise<void> {
        await this.repository.delete({id})
    }

    async deleteByHash(tokenHash: string): Promise<void> {
        await this.repository.delete({tokenHash})
    }

    async deleteExpired(userId: number): Promise<void> {
        await this.repository.delete({userId, expiresAt: LessThan(new Date())})
    }
}
