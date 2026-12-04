type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
	interface Locals extends Runtime {
		/** Email of the verified admin; set by the middleware on /admin routes only. */
		adminEmail?: string;
	}
}
