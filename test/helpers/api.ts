import http from "node:http";
import { AddressInfo } from "node:net";
import { app } from "../../src/app";
import { appDataSource } from "../../src/db/config/data-source";
import { seedPaymentMethods } from "../../src/db/seeds/payment-methods-seed";
import { resetRateLimits } from "../../src/http/middlewares/rate-limit-middleware";

export const REGISTRATION_KEY = "test-registration-key";
export const PASSWORD = "senha-forte-123";

let server: http.Server | undefined;
let baseUrl: string | undefined;

export async function startApi(): Promise<void> {
    if (baseUrl) return;
    if (!appDataSource.isInitialized) {
        await appDataSource.initialize();
        await appDataSource.runMigrations();
    }
    await seedPaymentMethods(appDataSource);

    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function stopApi(): Promise<void> {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
    baseUrl = undefined;
    if (appDataSource.isInitialized) await appDataSource.destroy();
}

export async function resetDatabase(): Promise<void> {
    const tables: {tablename: string}[] = await appDataSource.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('migrations', 'payment_methods')`
    );
    await appDataSource.query(`TRUNCATE ${tables.map(({tablename}) => `"${tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
    resetRateLimits();
}

export type ApiResponse = {
    status: number;
    body: any;
    headers: Headers;
};

type RequestOptions = {
    token?: string;
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
};

export async function request(method: string, path: string, options: RequestOptions = {}): Promise<ApiResponse> {
    if (!baseUrl) throw new Error("Chame startApi() antes");
    const headers: Record<string, string> = {...options.headers};
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.body !== undefined || options.rawBody !== undefined) headers["content-type"] = "application/json";

    const response = await fetch(baseUrl + path, {
        method,
        headers,
        body: options.rawBody ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    });
    const text = await response.text();
    let body: any = text;
    try {
        body = text ? JSON.parse(text) : null;
    } catch {
    }
    return {status: response.status, body, headers: response.headers};
}

export type TestUser = {
    id: number;
    email: string;
    token: string;
    refreshToken: string;
};

export async function createUser(name = "Ana"): Promise<TestUser> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}-${Math.random().toString(36).slice(2, 8)}@teste.dev`;
    const registered = await request("POST", "/users/register", {
        body: {name, email, password: PASSWORD},
        headers: {"x-registration-key": REGISTRATION_KEY},
    });
    if (registered.status !== 201) throw new Error(`Cadastro falhou: ${JSON.stringify(registered.body)}`);

    const login = await request("POST", "/users/login", {body: {email, password: PASSWORD}});
    if (login.status !== 200) throw new Error(`Login falhou: ${JSON.stringify(login.body)}`);
    return {id: registered.body.result.id, email, token: login.body.token, refreshToken: login.body.refreshToken};
}

export const PaymentMethod = {pix: 1, bankSlip: 2, cash: 3, debitCard: 4, creditCard: 5} as const;
export const Status = {pending: 0, paid: 1} as const;
export const CardType = {credit: 1, debit: 2, creditAndDebit: 3} as const;

async function created(response: Promise<ApiResponse>, key: string): Promise<any> {
    const result = await response;
    if (result.status !== 201) throw new Error(`Esperava 201, veio ${result.status}: ${JSON.stringify(result.body)}`);
    return result.body[key];
}

export const createAccount = (user: TestUser, overrides: Record<string, unknown> = {}) =>
    created(request("POST", "/bank-accounts/register", {
        token: user.token,
        body: {name: `Conta ${Math.random().toString(36).slice(2, 6)}`, accountType: 1, balance: "1000.00", balanceDate: "2026-01-01", ...overrides},
    }), "registeredBankAccount");

export const createCategory = (user: TestUser, type: 0 | 1 = 1, overrides: Record<string, unknown> = {}) =>
    created(request("POST", "/categories/register", {
        token: user.token,
        body: {name: `Categoria ${Math.random().toString(36).slice(2, 6)}`, icon: "tag", color: "#336699", type, ...overrides},
    }), "registeredCategory");

export const createCard = (user: TestUser, overrides: Record<string, unknown> = {}) =>
    created(request("POST", "/cards/register", {
        token: user.token,
        body: {
            name: `Cartão ${Math.random().toString(36).slice(2, 6)}`,
            cardType: CardType.credit,
            cardFlag: 2,
            limit: "1000.00",
            expiresIn: "12/30",
            lastFourDigits: String(1000 + Math.floor(Math.random() * 8999)),
            ...overrides,
        },
    }), "registeredCard");

export const registerExpense = (user: TestUser, body: Record<string, unknown>) =>
    request("POST", "/expenses/register", {
        token: user.token,
        body: {expenseKind: 1, description: "Gasto", date: "2026-03-10", status: Status.pending, ...body},
    });

export const registerIncome = (user: TestUser, body: Record<string, unknown>) =>
    request("POST", "/incomes/register", {
        token: user.token,
        body: {incomeKind: 1, date: "2026-03-10", status: Status.pending, ...body},
    });

export async function accountBalance(user: TestUser, accountId: number): Promise<number> {
    const response = await request("GET", "/bank-accounts/user-bank-accounts", {token: user.token});
    const account = response.body.bankAccounts.find((item: {id: number}) => item.id === accountId);
    return Number(account.balance);
}
