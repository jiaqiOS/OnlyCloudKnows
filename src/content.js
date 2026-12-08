// The typeface's name suggests that a model can only recognize what it has already seen.
const FONT_NAME = 'DejaVu Sans Condensed Bold';
const PATH_TO_FONT = chrome.runtime.getURL(
  'fonts/dejavu-sans-condensed-bold-webfont.woff2',
);

const PARENT_CLASSNAME = 'ock-extension-parentElement';
const CONTAINER_CLASSNAME = 'ock-extension-injectedContainer';
const IMAGE_CLASSNAME = 'ock-extension-labeledImage';

const MIN_IMAGE_SIZE = 60;
const PROCESSED_IMAGE_URLS = new Set();

let isSetup = false;

const lifecycle = {
  mutationObserver: null,
  intersectionObserver: null,
  animations: [],
};

const createContainer = () => {
  const container = document.createElement('div');
  Object.assign(container.style, {
    position: 'relative',
    width: '100%',
    height: '100%',
    border: '0',
    backgroundColor: 'transparent',
  });
  return container;
};

const createTextDiv = () => {
  const textDiv = document.createElement('div');
  Object.assign(textDiv.style, {
    position: 'absolute',
    zIndex: 100,
    left: '0',
    color: 'red',
    fontFamily: FONT_NAME,
    fontStyle: 'normal',
    textTransform: 'capitalize',
    textAlign: 'start',
    lineHeight: 'normal',
    wordBreak: 'normal',
    overflowWrap: 'normal',
  });
  return textDiv;
};

const fitAndCenterTextInImage = (image, textDiv, textSpan) => {
  TextFill(textDiv, {
    minFontPixels: 1,
    maxFontPixels: 300,
    autoResize: true,
    success: () => {
      textDiv.style.top = `${
        (image.offsetHeight - textSpan.offsetHeight) * 0.5
      }px`;
    },
    fail: () => {
      console.warn('Unable to resize text for image:', image);
    },
  });
};

const cycleLabels = (image, labels, textDiv, textSpan) => {
  let counter = 0;
  let start;
  const animation = {
    currentId: null,
  };

  const renderLabel = () => {
    textSpan.innerText = labels[counter];
    // Resize the text block for each label update, as the image size may have changed.
    textDiv.style.width = `${image.offsetWidth}px`;
    textDiv.style.height = `${image.offsetHeight}px`;
    fitAndCenterTextInImage(image, textDiv, textSpan);
  };

  const updateLabel = (timestamp) => {
    if (start === undefined) start = timestamp;
    const elapsed = timestamp - start;

    // Wait one second before displaying the first label.
    // Rendering immediately can misplace the text if the layout has not settled yet.
    if (elapsed >= 1000) {
      renderLabel();
      counter = (counter + 1) % labels.length;
      start = timestamp;
    }

    animation.currentId = requestAnimationFrame(updateLabel);
  };

  animation.currentId = requestAnimationFrame(updateLabel);
  lifecycle.animations.push(animation);
};

const overlayArtLabelsOverImage = (image, labels) => {
  const parentElement = image.parentElement;
  parentElement.classList.add(PARENT_CLASSNAME);
  image.classList.add(IMAGE_CLASSNAME);
  const container = createContainer();
  container.className = CONTAINER_CLASSNAME;
  const textDiv = createTextDiv();
  const textSpan = document.createElement('span');

  parentElement.insertBefore(container, image);
  container.appendChild(image);
  container.appendChild(textDiv);
  textDiv.appendChild(textSpan);

  cycleLabels(image, labels, textDiv, textSpan);
};

const requestLabelDetectionForImage = (image, url) => {
  const message = { action: 'fetchImage', data: url };

  chrome.runtime.sendMessage(message, (response) => {
    if (chrome.runtime.lastError) {
      console.warn(chrome.runtime.lastError.message);
    } else if (isSetup && response && response.length > 0) {
      overlayArtLabelsOverImage(image, response);
    }
  });
};

const processUrlIfNew = (url) => {
  if (url && !PROCESSED_IMAGE_URLS.has(url)) {
    PROCESSED_IMAGE_URLS.add(url);
    return true;
  }
  return false;
};

const extractImageUrlFrom = (element) => {
  if (
    element.offsetWidth < MIN_IMAGE_SIZE ||
    element.offsetHeight < MIN_IMAGE_SIZE
  ) {
    return;
  }

  let url = '';
  try {
    if (element.tagName.toLowerCase() === 'img') {
      url = new URL(element.currentSrc || element.src, window.location.href)
        .href;
    } else if (element.style.backgroundImage) {
      const backgroundImageUrl = element.style.backgroundImage
        .replace(/^url\(["']?/, '')
        .replace(/["']?\)$/, '');
      url = new URL(backgroundImageUrl, window.location.href).href;
    }
  } catch (e) {
    console.warn(
      'Unable to construct valid image URL from element:',
      element,
      e,
    );
  }

  if (processUrlIfNew(url)) {
    requestLabelDetectionForImage(element, url);
  }
};

const initIntersectionObserver = () => {
  if (!lifecycle.intersectionObserver) {
    lifecycle.intersectionObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            extractImageUrlFrom(entry.target);
            observer.unobserve(entry.target);
          }
        });
      },
      {
        root: null,
        rootMargin: '0px',
        threshold: 0.5,
      },
    );
  }
};

const observeVisible = (elements) => {
  initIntersectionObserver();
  elements.forEach((element) =>
    lifecycle.intersectionObserver.observe(element),
  );
};

const handleAddedElements = (summaries) => {
  const summary = summaries[0];
  observeVisible(summary.added);
};

let isWebFontLoaded = false;

const loadWebFont = async () => {
  if (isWebFontLoaded) return;
  const webfont = new FontFace(FONT_NAME, `url(${PATH_TO_FONT})`);
  await webfont.load();
  document.fonts.add(webfont);
  isWebFontLoaded = true;
};

const setup = async () => {
  if (isSetup) return;
  isSetup = true;

  try {
    await loadWebFont();
  } catch (e) {
    console.error('Failed to load DejaVu font:', e);
  }
  if (!isSetup) return;

  const elements = document.querySelectorAll('img, *[style]');
  observeVisible(elements);

  try {
    lifecycle.mutationObserver = new MutationSummary({
      callback: handleAddedElements,
      queries: [{ element: 'img, *[style]' }],
    });
  } catch (e) {
    console.error('Failed to initialize MutationSummary:', e);
  }
};

const cleanupLifecycle = () => {
  if (lifecycle.mutationObserver) {
    lifecycle.mutationObserver.disconnect();
    lifecycle.mutationObserver = null;
  }

  if (lifecycle.intersectionObserver) {
    lifecycle.intersectionObserver.disconnect();
    lifecycle.intersectionObserver = null;
  }

  lifecycle.animations.forEach((animation) =>
    cancelAnimationFrame(animation.currentId),
  );
  lifecycle.animations = [];
};

const removeOverlaysAndRestoreImages = () => {
  const parentElements = document.getElementsByClassName(PARENT_CLASSNAME);
  while (parentElements.length > 0) {
    const parentElement = parentElements[0];
    const containers =
      parentElement.getElementsByClassName(CONTAINER_CLASSNAME);
    while (containers.length > 0) {
      const container = containers[0];
      const image = container.getElementsByClassName(IMAGE_CLASSNAME)[0];
      if (image) {
        parentElement.insertBefore(image, container);
        parentElement.removeChild(container);
        image.classList.remove(IMAGE_CLASSNAME);
      }
    }
    parentElement.classList.remove(PARENT_CLASSNAME);
  }
};

const teardown = () => {
  isSetup = false;
  cleanupLifecycle();
  removeOverlaysAndRestoreImages();
  PROCESSED_IMAGE_URLS.clear();
};

chrome.storage.local.get(['status']).then((storedSetting) => {
  if (storedSetting.status) setup();
});

chrome.storage.onChanged.addListener((changes) => {
  const changedItems = Object.keys(changes);

  for (const item of changedItems) {
    if (changes[item].newValue) {
      setup();
    } else {
      teardown();
    }
  }
});
