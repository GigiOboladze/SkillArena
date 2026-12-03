# The image every student program runs in. Deliberately tiny: just Node.
# Built once on the runner host:  docker build -t skillarena-js-sandbox:latest runner/sandbox
FROM node:22-alpine

# No package managers inside the sandbox - nothing to install at run time.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && mkdir -p /sandbox

WORKDIR /sandbox
# Unprivileged "nobody" - the runner also forces --user 65534:65534.
USER 65534:65534
# No shell entrypoint (the base image has docker-entrypoint.sh): node runs directly.
ENTRYPOINT []
CMD ["node", "/sandbox/main.js"]
