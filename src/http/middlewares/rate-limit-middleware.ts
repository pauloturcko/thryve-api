import {NextFunction, Request, Response} from "express";
import {ErrorCode} from "../../errors";

type RateLimitOptions = {
    name: string;
    max: number;
    windowMs: number;
};

type Window = {count: number, resetAt: number};

const windows = new Map<string, Window>();

export function rateLimit({name, max, windowMs}: RateLimitOptions) {
    return (req: Request, res: Response, next: NextFunction) => {
        const now = Date.now();
        const key = `${name}:${req.ip}`;
        const current = windows.get(key);
        const window = current && current.resetAt > now ? current : {count: 0, resetAt: now + windowMs};

        window.count += 1;
        windows.set(key, window);

        if (window.count > max) {
            res.setHeader("Retry-After", String(Math.ceil((window.resetAt - now) / 1000)));
            res.status(429).json({code: ErrorCode.tooManyRequests, message: "Too many requests"});
            return;
        }
        next();
    };
}

export function resetRateLimits(): void {
    windows.clear();
}
