"""The matplotlib backend of the notebook: `plt.show()` puts the figures in the output of the cell."""

import datara
from matplotlib.backend_bases import FigureManagerBase as FigureManager  # noqa: F401
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas  # noqa: F401


def show(*_args, **_kwargs) -> None:
    datara.show_figures()
