{ pkgs, lib, config, inputs, ... }:

let
  pkgs-unstable = import inputs.nixpkgs-unstable { system = pkgs.stdenv.system; };
in {
    packages = [
        pkgs-unstable.bun
    ];

    certificates = [
        "linday.internal"
    ];

    hosts = {
        "linday.internal" = "127.0.0.1";
    };

    services.caddy = {
        enable = false;
        config = ''
            linday.internal {
                tls ${config.env.DEVENV_STATE}/mkcert/linday.internal.pem ${config.env.DEVENV_STATE}/mkcert/linday.internal-key.pem

                reverse_proxy localhost:8100
            }
        '';
    };

    processes.web = {
        exec = "exec bun --bun vite dev --host 0.0.0.0 --port 8100";
        cwd = "apps/web";
        env = {
            NODE_ENV = "development";
        };
    };

    languages.rust = {
        enable = true;
        channel = "stable";
    };

    dotenv.enable = true;
}
