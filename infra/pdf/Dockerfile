FROM gotenberg/gotenberg:9.10.3-chromium@sha256:f339353ebf27d49280c3fe009adf5318c2df19d52abd65d42db0380e79259644

USER root
COPY fonts/ /usr/local/share/fonts/qerp/
RUN fc-cache -f
USER gotenberg
