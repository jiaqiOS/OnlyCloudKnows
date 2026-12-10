// Class names assigned to elements by this script.
const PARENT_CLASSNAME = 'ock-extension-parent';
const CONTAINER_CLASSNAME = 'ock-extension-container';
const IMAGE_CLASSNAME = 'ock-extension-image';

// The typeface's name suggests that a model can only recognize
// what it has already seen.
const FONT_NAME = 'DejaVu Sans Condensed Bold';
const FONT_URL = chrome.runtime.getURL(
  'fonts/dejavu-sans-condensed-bold-webfont.woff2',
);

const IMAGE_CANDIDATE_SELECTOR = 'img, *[style]';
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
      console.warn('Unable to fit font size for image:', image);
    },
  });
};

const cycleLabels = (image, labels, textDiv, textSpan) => {
  let counter = 0;
  let start;
  const animation = { currentId: null };

  const renderLabel = () => {
    textSpan.innerText = labels[counter];
    // Resize the text block for each label update,
    // as the image size may have changed.
    textDiv.style.width = `${image.offsetWidth}px`;
    textDiv.style.height = `${image.offsetHeight}px`;
    fitAndCenterTextInImage(image, textDiv, textSpan);
  };

  const updateLabel = (timestamp) => {
    if (start === undefined) start = timestamp;
    const elapsed = timestamp - start;
    // Wait one second before displaying the first label.
    // Rendering immediately can misplace the text
    // if the layout has not settled yet.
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

const extractImageUrl = (element) => {
  try {
    if (element.tagName.toLowerCase() === 'img') {
      return new URL(element.currentSrc || element.src, window.location.href)
        .href;
    } else if (element.style.backgroundImage) {
      const backgroundImageUrl = element.style.backgroundImage
        .replace(/^url\(["']?/, '')
        .replace(/["']?\)$/, '');
      return new URL(backgroundImageUrl, window.location.href).href;
    }
  } catch (e) {
    console.warn(
      'Unable to construct valid image URL from element:',
      element,
      e,
    );
  }
  return '';
};

const processImageCandidate = (element) => {
  if (
    element.offsetWidth < MIN_IMAGE_SIZE ||
    element.offsetHeight < MIN_IMAGE_SIZE
  ) {
    return;
  }

  const url = extractImageUrl(element);
  if (!url || PROCESSED_IMAGE_URLS.has(url)) return;
  PROCESSED_IMAGE_URLS.add(url);
  requestLabelDetectionForImage(element, url);
};

const observeIntersection = (elements) => {
  if (!lifecycle.intersectionObserver) {
    lifecycle.intersectionObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            processImageCandidate(entry.target);
            observer.unobserve(entry.target);
          }
        });
      },
    );
  }

  elements.forEach((element) =>
    lifecycle.intersectionObserver.observe(element),
  );
};

const observeMutation = () => {
  try {
    lifecycle.mutationObserver = new MutationSummary({
      callback: (summaries) => {
        // Each query returns a summary of changes.
        // Currently there is only one query.
        const summary = summaries[0];
        observeIntersection(summary.added);
      },
      queries: [{ element: IMAGE_CANDIDATE_SELECTOR }],
    });
  } catch (e) {
    console.error('Failed to initialize MutationSummary:', e);
  }
};

let isFontLoaded = false;

const loadFont = async () => {
  if (isFontLoaded) return;
  try {
    const dejaVuFont = new FontFace(FONT_NAME, `url(${FONT_URL})`);
    await dejaVuFont.load();
    document.fonts.add(dejaVuFont);
    isFontLoaded = true;
  } catch (e) {
    console.error('Failed to load DejaVu font:', e);
  }
};

const setup = async () => {
  if (isSetup) return;
  isSetup = true;

  await loadFont();
  if (!isSetup) return;

  observeMutation();
  const elements = document.querySelectorAll(IMAGE_CANDIDATE_SELECTOR);
  observeIntersection(elements);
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
        container.before(image);
        image.classList.remove(IMAGE_CLASSNAME);
      }
      // Remove the container even if no image is found
      // to prevent an infinite loop.
      container.remove();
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

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes.status) return;

  if (changes.status.newValue) {
    setup();
  } else {
    teardown();
  }
});
