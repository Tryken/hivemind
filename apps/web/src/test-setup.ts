import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

// Unter Last (parallele Testläufe, CI) reicht das Standard-Timeout von 1 s nicht.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => cleanup());
