import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Users } from "./users";

@Entity("refresh_tokens")
export class RefreshToken {
    @PrimaryGeneratedColumn()
    id: number;

    @Index("IDX_refresh_tokens_user")
    @Column({name: "user_id", type: "int"})
    userId: number;

    @Column({name: "token_hash", type: "char", length: 64, unique: true})
    tokenHash: string;

    @Column({name: "expires_at", type: "timestamp"})
    expiresAt: Date;

    @CreateDateColumn({name: "created_at", type: "timestamp"})
    createdAt: Date;

    @ManyToOne(() => Users, {onDelete: "CASCADE"})
    @JoinColumn({name: "user_id"})
    owner: Users;
}
