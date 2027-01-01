// Screen errors go to this system's API, which counts them for the IT Hub.
import { screenErrorReporter } from '@2990s/shared/report-screen-error';

export const screenErrors = screenErrorReporter('pos', import.meta.env.VITE_API_URL, window);
