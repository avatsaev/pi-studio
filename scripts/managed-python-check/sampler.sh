#!/bin/bash
# Runs inside a check container (as the daemon's user), next to the daemon: reads /proc about 50 times a second
# and writes /work/sampler.log. Pure bash, no `ps`, so it works in a bare image. Lines:
#
#   NEW  <t> <pid> <ppid> <comm> <cmdline>          a process seen for the first time (its parent is the sampler: skipped)
#   UV   <t> <pid> <ppid> <comm> <nice> <threads> <VmHWM kB> <VmRSS kB>   uv and everything below it
#   DU   <t> <python/tmp kB> <container /tmp kB> <python/ kB>             once a second
#   CG   <t> <memory.current> <memory.peak>        the container's cgroup (bytes), once a second
#
# `t` is $EPOCHREALTIME. Stop it with `kill $(cat /work/sampler.pid)`.
home="${1:-/work/psh}"
out=/work/sampler.log
echo $$ > /work/sampler.pid
me=$$
: > "$out"
declare -A seen
tick=0
while :; do
  declare -A pp=() cm=() ni=() th=()
  pids=()
  for d in /proc/[0-9]*; do
    p=${d#/proc/}
    { s=$(<"$d/stat"); } 2>/dev/null || continue
    comm=${s#*(}; comm=${comm%)*}
    r=${s##*) }
    set -- $r
    pp[$p]=$2; cm[$p]=$comm; ni[$p]=${17}; th[$p]=${18}
    pids+=("$p")
  done
  now=$EPOCHREALTIME
  for p in "${pids[@]}"; do
    [ -n "${seen[$p]}" ] && continue
    seen[$p]=1
    [ "${pp[$p]}" = "$me" ] && continue
    cmd=$(tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null)
    echo "NEW $now $p ${pp[$p]} ${cm[$p]} ${cmd:0:160}" >> "$out"
  done
  for p in "${pids[@]}"; do
    a=$p; depth=0; under=0
    while [ "$a" -gt 1 ] && [ $depth -lt 12 ]; do
      if [ "${cm[$a]}" = uv ]; then under=1; break; fi
      a=${pp[$a]:-0}; depth=$((depth + 1))
    done
    [ $under = 1 ] || continue
    hwm=0; rss=0
    while IFS=$': \t' read -r k v _; do
      case $k in VmHWM) hwm=$v ;; VmRSS) rss=$v ;; esac
    done < "/proc/$p/status" 2>/dev/null
    echo "UV $now $p ${pp[$p]} ${cm[$p]} ${ni[$p]} ${th[$p]} $hwm $rss" >> "$out"
  done
  tick=$((tick + 1))
  if [ $((tick % 25)) = 0 ]; then
    t=$(du -sk "$home/python/tmp" 2>/dev/null | cut -f1)
    g=$(du -sk /tmp 2>/dev/null | cut -f1)
    h=$(du -sk "$home/python" 2>/dev/null | cut -f1)
    echo "DU $now ${t:-0} ${g:-0} ${h:-0}" >> "$out"
    if [ -r /sys/fs/cgroup/memory.current ]; then
      echo "CG $now $(cat /sys/fs/cgroup/memory.current) $(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0)" >> "$out"
    fi
  fi
  sleep 0.02
done
