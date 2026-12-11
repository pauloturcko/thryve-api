import {z} from "zod";
import {AccountTypeEnum} from "../../db/enum/account-type-enum";
import {dateValidator, idValidator, nameValidator, moneyValidator} from "./common-validator";
import {todayInTimeZone} from "../../utils/date";

const balanceValidator = moneyValidator("Saldo inválido")
    .transform((value) => value.toFixed(2));

export const createBankAccountValidator = z.object({
    name: nameValidator,

    accountType: z.enum(AccountTypeEnum),

    balance: balanceValidator.default("0.00"),

    balanceDate: dateValidator.default(() => todayInTimeZone()),
});

export const updateBankAccountValidator = createBankAccountValidator
    .omit({balanceDate: true})
    .partial()
    .extend({
        id: idValidator,
        balance: balanceValidator.optional(),
    });

export const deleteBankAccountValidator = z.object({
    id: idValidator,
});

export const adjustBankAccountBalanceValidator = z.object({
    id: idValidator,
    balance: balanceValidator,
});
