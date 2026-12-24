import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

// @intent Unlike JwtAuthGuard, never rejects the request -- a missing/invalid/expired token
// just leaves req.user undefined (anonymous), while a valid one still populates it. For a route
// that's public by default (e.g. the registry proxy's GET endpoints) but wants to recognize a
// caller when they ARE logged in, so it can apply an ownership-based bypass on top of its
// normal public-access check.
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  handleRequest<TUser = unknown>(err: unknown, user: TUser): TUser {
    return (user ?? undefined) as TUser;
  }
}

