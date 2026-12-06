import { CardFlagEnum } from "../enum/card-flag-enum";
import {CardTypeEnum} from "../enum/card-type-enum";

export interface CreateCardDto {
    userId: number;
    name: string;
    slug: string;
    cardType: CardTypeEnum;
    cardFlag: CardFlagEnum;
    expiresIn: Date;
    limit: string | null;
    spendingCap: string | null;
    lastFourDigits: string;
    bankAccountId: number | null;
}

export type UpdateCardDTO = Partial<CreateCardDto> & {
    id: number;
}