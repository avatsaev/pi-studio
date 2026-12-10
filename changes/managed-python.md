---
type: added
products: daemon
---

The Science pack needs a Python with numpy, pandas and Matplotlib. The daemon uses the host's `python3` when it has them, and otherwise installs its own into `$PI_STUDIO_HOME/python/` (about 350 MB). Every Pi process gets its path as `PI_STUDIO_PYTHON`. Set `PI_STUDIO_MANAGED_PYTHON=false` to never install one.
