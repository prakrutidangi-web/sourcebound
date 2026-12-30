import os

# ONNX Runtime, which runs our embedding model, reports usage to Microsoft by default.
# This turns all of it off, but only if it is set before the library is first imported.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"
