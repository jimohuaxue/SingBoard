# Reuse the matching Xboard runtime, locked Composer dependencies & supervisor.
ARG UPSTREAM=ghcr.io/cedar2025/xboard@sha256:493c71b7c991c40eb3e114ccc6cbeda89d42b31e5a6341dd3eb9d7929dd7c13f
FROM ${UPSTREAM}
WORKDIR /www
COPY --chown=www:www .env.example .env.example
COPY --chown=www:www app/ app/
COPY --chown=www:www resources/ resources/
COPY --chown=www:www theme/Xboard/dashboard.blade.php theme/Xboard/dashboard.blade.php
COPY --chown=www:www routes/web.php routes/web.php
COPY --chown=www:www public/singboard/ public/singboard/
RUN test -s public/assets/admin/manifest.json && test -s theme/Xboard/assets/umi.js && php -r 'exit(function_exists("sodium_crypto_scalarmult_base") ? 0 : 1);'
