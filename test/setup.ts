process.env.DB_HOST ??= "localhost";
process.env.DB_PORT ??= "5432";
process.env.DB_USER ??= "postgres";
process.env.DB_PASSWORD ??= "postgres";
process.env.DB_NAME ??= "thryve_test";
process.env.DB_SSL ??= "false";
process.env.DATABASE_URL = "";
process.env.JWT_SECRET = "test-jwt-secret";
process.env.REGISTRATION_KEY = "test-registration-key";
process.env.CLIENT_URL = "https://thryve.pauloturcko.dev";
process.env.DB_LOGGING = "false";

const databaseName = process.env.DB_NAME;
if (!/(_test|_ci)$/.test(databaseName)) {
    throw new Error(`Os testes só rodam em banco terminado em _test ou _ci (recebido: ${databaseName})`);
}
