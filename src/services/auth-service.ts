import {authValidator, refreshTokenValidator} from "./validators/auth-validator";
import {verifyPassword} from "../utils/hash-password";
import {generateToken} from "../utils/jwt";
import {UsersRepository} from "../db/repository/users-repository";
import {UsersService} from "./users-service";
import {UnauthorizedError, ErrorCode} from "../errors";
import {RefreshTokenRepository} from "../db/repository/refresh-token-repository";
import {generateRefreshToken, hashRefreshToken, refreshTokenExpiry} from "../utils/refresh-token";

export class AuthService {
    private userRepository: UsersRepository;
    private usersService: UsersService;
    private refreshTokenRepository: RefreshTokenRepository;

    constructor() {
        this.userRepository = new UsersRepository();
        this.usersService = new UsersService();
        this.refreshTokenRepository = new RefreshTokenRepository();
    }

    async authentication(data: unknown) {
        const {email, password} = authValidator.parse(data);

        const user = await this.userRepository.loadByEmail(email);
        if (!user) {
            throw new UnauthorizedError(ErrorCode.invalidCredentials);
        }

        const isPasswordValid = await verifyPassword(password, user.password);
        if (!isPasswordValid) {
            throw new UnauthorizedError(ErrorCode.invalidCredentials);
        }

        const token = generateToken(user.id);
        const refreshToken = await this.issueRefreshToken(user.id);
        const loggedUser = await this.usersService.getLoggedUser(user.id);

        return {
            token,
            refreshToken,
            user: {
                id: loggedUser.user.id,
                name: loggedUser.user.name,
                email: loggedUser.user.email,
                createdAt: loggedUser.user.createdAt,
                profilePicture: loggedUser.user.profilePicture,
            },
            systemPreferences: loggedUser.systemPreferences,
            paymentPreferences: loggedUser.paymentPreferences,
        };
    }

    async refresh(data: unknown) {
        const {refreshToken} = refreshTokenValidator.parse(data);

        const stored = await this.refreshTokenRepository.loadByHash(hashRefreshToken(refreshToken));
        if (!stored) throw new UnauthorizedError(ErrorCode.invalidRefreshToken);

        await this.refreshTokenRepository.delete(stored.id);
        if (stored.expiresAt < new Date()) throw new UnauthorizedError(ErrorCode.invalidRefreshToken);

        const user = await this.userRepository.loadById(stored.userId);
        if (!user) throw new UnauthorizedError(ErrorCode.invalidRefreshToken);

        return {
            token: generateToken(user.id),
            refreshToken: await this.issueRefreshToken(user.id),
        };
    }

    async logout(data: unknown): Promise<void> {
        const {refreshToken} = refreshTokenValidator.parse(data);
        await this.refreshTokenRepository.deleteByHash(hashRefreshToken(refreshToken));
    }

    private async issueRefreshToken(userId: number): Promise<string> {
        await this.refreshTokenRepository.deleteExpired(userId);

        const refreshToken = generateRefreshToken();
        await this.refreshTokenRepository.create({
            userId,
            tokenHash: hashRefreshToken(refreshToken),
            expiresAt: refreshTokenExpiry(),
        });
        return refreshToken;
    }
}
