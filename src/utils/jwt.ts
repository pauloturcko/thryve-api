import jwt from 'jsonwebtoken'

const jwtSecret = (): string => {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET não está configurado");
    return secret;
}

// Chamado na subida da API: sem a chave, ela nem inicia (antes caía num valor fixo, "secret",
// e qualquer pessoa conseguiria assinar um token válido).
export function assertJwtSecret(): void {
    jwtSecret();
}

export function generateToken (userId: number | undefined): string {
    return jwt.sign({
        userId
    },
        jwtSecret(),
        {expiresIn: '1h'}
    )
}

export function verifyToken (token: string): any {
    // Só HS256, o algoritmo com que a API assina: recusa tokens com outro "alg", inclusive "none".
    return jwt.verify(token, jwtSecret(), {algorithms: ['HS256']})
}
