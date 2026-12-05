type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
	interface Locals extends Runtime {
		/** Username of the signed-in admin; set by the middleware on /admin routes only. */
		adminUser?: string;
	}
}
