import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'hm:public';
export const ALLOW_PENDING_MFA = 'hm:pending-mfa';

/** Route needs no session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Route accepts a session whose second factor is still open (only the code check). */
export const AllowPendingMfa = () => SetMetadata(ALLOW_PENDING_MFA, true);
