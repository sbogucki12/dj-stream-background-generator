// Use highp where the device supports it in fragment shaders; never refuse to run.
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#define DJ_HIGHP 1
#else
precision mediump float;
#endif
