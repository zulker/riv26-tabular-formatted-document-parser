import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Minimal mocks for modules used by S3Upload and its Redux action creators.
// These must be declared before any imports that reference these modules.
// ---------------------------------------------------------------------------

// Track how many times uploadData has been called per test
let uploadCallCount = 0;

vi.mock('aws-amplify/storage', () => ({
    uploadData: vi.fn(() => {
        uploadCallCount += 1;
        if (uploadCallCount === 1) {
            // First upload (the file itself) succeeds
            return {
                result: Promise.resolve({ key: 'mock-key' }),
            };
        }
        // Second upload (the JSON metadata) fails - this is the bug scenario
        return {
            result: Promise.reject(new Error('S3 metadata upload failed')),
        };
    }),
}));

// Mock aws-amplify/api so action creators do not throw
vi.mock('aws-amplify/api', () => ({
    post: vi.fn(() => ({ response: Promise.resolve({}) })),
    patch: vi.fn(() => ({ response: Promise.resolve({}) })),
    get: vi.fn(() => ({
        response: Promise.resolve({ body: { json: async () => ({}) } }),
    })),
}));

// ---------------------------------------------------------------------------
// Import the component AFTER mocks are registered
// ---------------------------------------------------------------------------
import { createStore, combineReducers, applyMiddleware } from 'redux';
import { thunk } from 'redux-thunk';
import { render, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import userEvent from '@testing-library/user-event';
import S3Upload from './S3Upload';

// Minimal reducers required by mapStateToProps
function appStateReducer(state = { processingFinished: false, status: {} }, action) {
    switch (action.type) {
        case 'PROCESSING_INITIATED':
            return { ...state, processingFinished: false };
        case 'PROCESSING_FINISHED':
            return { ...state, processingFinished: true };
        case 'CLEAR_PROCESSING_STATE':
            return { ...state, processingFinished: false, status: {} };
        default:
            return state;
    }
}
function notificationReducer(state = { notifications: [] }) {
    return state;
}

function makeStore() {
    return createStore(
        combineReducers({ appState: appStateReducer, notification: notificationReducer }),
        applyMiddleware(thunk)
    );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('S3Upload handleSubmit error handling', () => {
    beforeEach(() => {
        uploadCallCount = 0;
    });

    it('does not emit an unhandled promise rejection when the second uploadData rejects', async () => {
        // Capture unhandled rejections: if one fires, the test fails
        const unhandledRejections = [];
        const onUnhandledRejection = (event) => {
            unhandledRejections.push(event.reason);
        };
        window.addEventListener('unhandledrejection', onUnhandledRejection);

        const store = makeStore();
        render(
            <Provider store={store}>
                <S3Upload />
            </Provider>
        );

        // Simulate selecting a valid PDF file so the file options section appears
        const fileInput = document.getElementById('fileUpload');
        expect(fileInput).not.toBeNull();

        const testFile = new File(['dummy content'], 'test.pdf', { type: 'application/pdf' });
        await userEvent.upload(fileInput, testFile);

        // The submit button should now be visible after file selection
        const submitBtn = document.getElementById('submit-btn');
        expect(submitBtn).not.toBeNull();

        await userEvent.click(submitBtn);

        // Wait for both promises to settle; the .catch() in handleSubmit should
        // fire on the second-upload failure without leaving an unhandled rejection.
        await waitFor(
            () => {
                expect(unhandledRejections).toHaveLength(0);
            },
            { timeout: 2000 }
        );

        // Assert the spinner stops — isProcessing must return to false so the
        // loading message disappears and the upload button becomes visible again.
        await waitFor(
            () => {
                expect(document.querySelector('.loading-message')).toBeNull();
                expect(document.getElementById('submit-btn')).not.toBeNull();
            },
            { timeout: 2000 }
        );

        window.removeEventListener('unhandledrejection', onUnhandledRejection);
    });
});
