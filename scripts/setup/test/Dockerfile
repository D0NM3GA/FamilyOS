# A stand-in for a fresh Debian 13 server, for scripts/setup/test/run.sh: systemd as the first
# process (so systemctl, cron and Docker's own service work as on a VM), an `admin` account
# (uid 1000) like the one the Debian installer makes, and nothing the installer adds itself.
FROM debian:trixie@sha256:3cda3ca472ce45507a5109c6a3907093e24d9ae67d55954c9a07a45665dafba2
ENV container=docker
RUN apt-get update -q \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends systemd systemd-sysv dbus iproute2 procps kmod \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -u 1000 -s /bin/bash admin \
 && systemctl mask getty.target console-getty.service systemd-firstboot.service systemd-networkd-wait-online.service
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
