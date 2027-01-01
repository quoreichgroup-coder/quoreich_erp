FROM gotenberg/gotenberg:9.18.0-chromium@sha256:3fb9057a3d7ffb54cfdaa61ae8f8e822fe70feabdb5ae8d85b5df7e463a4dddb

USER root
COPY fonts/ /usr/local/share/fonts/qerp/
RUN fc-cache -f
USER gotenberg
