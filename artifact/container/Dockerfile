# One Collab Space installation on the AppBoundry host, in a container. Not a product image: the artifact is the
# product (artifact/dist-app/collab-space.app); this only runs it. State lives on the /data volume, never in the
# container, so a container can be removed and replaced. Credentials for bindings come from the environment.
#
#   npm run build:artifact
#   docker build -f artifact/container/Dockerfile -t collab-space-appboundry .
#   scripts/artifact-container-smoke.sh
FROM node:26-slim
RUN npm install -g @appport/appboundry@1.16.0 && appboundry --version
COPY artifact/dist-app/collab-space.app /app/collab-space.app
VOLUME /data
ENV PORT=8080
# --capabilities /data/bindings.json may be appended by the operator (docker run … <image> --capabilities …).
ENTRYPOINT ["sh", "-c", "exec appboundry run /app/collab-space.app --state /data/state --bind 0.0.0.0 --port \"$PORT\" --environment production --accounts operator-sessions \"$@\"", "--"]
