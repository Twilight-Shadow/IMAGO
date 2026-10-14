from pybind11.setup_helpers import Pybind11Extension, build_ext
from setuptools import setup

setup(
    ext_modules=[Pybind11Extension(
        "mira_mem._hsgm",
        ["src/hsgm/python/binding.cc", "src/hsgm/src/hypergraph.cc", "src/hsgm/src/matcher.cc"],
        include_dirs=["src/hsgm/include"], cxx_std=17,
        extra_compile_args=["-O3", "-Wno-unknown-pragmas"],
    )],
    cmdclass={"build_ext": build_ext},
)
