use crate::app::settings::load_settings;
use crate::app::state::{AppState, PreviewTarget};
#[cfg(target_os = "android")]
use crate::render::gpu::display::PlatformSurface;
#[cfg(target_os = "linux")]
use crate::render::gpu::display::WGPU_DISPLAY_FAILED;
use crate::render::gpu::display::WgpuDisplay;
#[cfg(not(target_os = "android"))]
use crate::render::gpu::display::{build_wgpu_display, surface_for_window};
use crate::render::gpu::pipelines::GpuPipelines;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::Manager;

#[derive(Default)]
struct GpuDiagnosticsState {
    adapter_name: String,
    driver: String,
    driver_info: String,
    backend: String,
    device_type: String,
    is_software: bool,
    device_lost_count: u64,
    context_recreation_count: u64,
    last_error: Option<String>,
    last_preview_gpu_ms: Option<f32>,
    last_preview_readback_encode_ms: Option<f32>,
    last_preview_total_ms: Option<f32>,
    last_preview_width: Option<u32>,
    last_preview_height: Option<u32>,
    last_preview_interactive: Option<bool>,
    last_raw_decode_mode: Option<String>,
    last_raw_decode_reason: Option<String>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct GpuDiagnostics {
    pub adapter_name: String,
    pub driver: String,
    pub driver_info: String,
    pub backend: String,
    pub device_type: String,
    pub is_software: bool,
    pub raw_decoding_setting: String,
    pub raw_decoding_active: String,
    pub raw_decoding_reason: Option<String>,
    pub device_lost_count: u64,
    pub context_recreation_count: u64,
    pub last_error: Option<String>,
    pub last_preview_gpu_ms: Option<f32>,
    pub last_preview_readback_encode_ms: Option<f32>,
    pub last_preview_total_ms: Option<f32>,
    pub last_preview_width: Option<u32>,
    pub last_preview_height: Option<u32>,
    pub last_preview_interactive: Option<bool>,
}

static GPU_DIAGNOSTICS: Mutex<Option<GpuDiagnosticsState>> = Mutex::new(None);

fn with_diagnostics<T>(f: impl FnOnce(&mut GpuDiagnosticsState) -> T) -> T {
    let mut guard = GPU_DIAGNOSTICS.lock().unwrap_or_else(|e| e.into_inner());
    let state = guard.get_or_insert_with(GpuDiagnosticsState::default);
    f(state)
}

fn backend_display_name(backend: wgpu::Backend, device_type: wgpu::DeviceType) -> &'static str {
    if device_type == wgpu::DeviceType::Cpu {
        return "Software";
    }
    match backend {
        wgpu::Backend::Vulkan => "Vulkan",
        wgpu::Backend::Gl => "OpenGL",
        wgpu::Backend::Metal => "Metal",
        wgpu::Backend::Dx12 => "DirectX 12",
        wgpu::Backend::BrowserWebGpu => "WebGPU",
        _ => "Unknown",
    }
}

fn device_type_display_name(device_type: wgpu::DeviceType) -> &'static str {
    match device_type {
        wgpu::DeviceType::IntegratedGpu => "Integrated GPU",
        wgpu::DeviceType::DiscreteGpu => "Discrete GPU",
        wgpu::DeviceType::VirtualGpu => "Virtual GPU",
        wgpu::DeviceType::Cpu => "Software (CPU)",
        wgpu::DeviceType::Other => "Other",
    }
}

pub fn record_gpu_error(label: &str, message: &str) {
    let formatted = format!("{}: {}", label, message.trim());
    with_diagnostics(|diag| {
        diag.last_error = Some(formatted);
    });
}

pub fn record_device_lost(label: &str, message: &str) {
    let formatted = format!("{} lost: {}", label, message.trim());
    with_diagnostics(|diag| {
        diag.device_lost_count = diag.device_lost_count.saturating_add(1);
        diag.last_error = Some(formatted);
    });
}

pub fn record_preview_timing(
    gpu_ms: f32,
    readback_encode_ms: f32,
    total_ms: f32,
    width: u32,
    height: u32,
    is_interactive: bool,
) {
    with_diagnostics(|diag| {
        diag.last_preview_gpu_ms = Some(gpu_ms);
        diag.last_preview_readback_encode_ms = Some(readback_encode_ms);
        diag.last_preview_total_ms = Some(total_ms);
        diag.last_preview_width = Some(width);
        diag.last_preview_height = Some(height);
        diag.last_preview_interactive = Some(is_interactive);
    });
}

pub fn record_raw_decode_status(mode: &str, reason: Option<&str>) {
    with_diagnostics(|diag| {
        diag.last_raw_decode_mode = Some(mode.to_string());
        diag.last_raw_decode_reason = reason.map(|r| r.to_string());
    });
}

pub fn clear_raw_decode_status() {
    with_diagnostics(|diag| {
        diag.last_raw_decode_mode = None;
        diag.last_raw_decode_reason = None;
    });
}

#[tauri::command]
pub fn get_gpu_diagnostics(
    state: tauri::State<AppState>,
    app_handle: tauri::AppHandle,
) -> GpuDiagnostics {
    let context = current_gpu_context(&state);
    let settings = load_settings(app_handle).unwrap_or_default();
    let raw_decoding_setting = settings.raw_decoding.unwrap_or_else(|| "auto".to_string());
    let kernels_failed = crate::decode::gpu_fallback::kernels_failed();
    let cpu_limit = crate::decode::gpu_fallback::cpu_limit();
    let shares_gl = context
        .as_ref()
        .is_some_and(GpuContext::shares_one_gl_context);

    with_diagnostics(|diag| {
        if let Some(ctx) = &context
            && diag.adapter_name.is_empty()
        {
            let info = ctx.adapter.get_info();
            diag.adapter_name = info.name;
            diag.driver = info.driver;
            diag.driver_info = info.driver_info;
            diag.backend = backend_display_name(info.backend, info.device_type).to_string();
            diag.device_type = device_type_display_name(info.device_type).to_string();
            diag.is_software = info.device_type == wgpu::DeviceType::Cpu;
        }

        let stale_cpu_setting = raw_decoding_setting != "cpu"
            && diag.last_raw_decode_reason.as_deref() == Some("Configured to CPU");

        let (raw_decoding_active, raw_decoding_reason) = if raw_decoding_setting == "cpu" {
            ("CPU".to_string(), Some("Configured to CPU".to_string()))
        } else if !stale_cpu_setting && let Some(mode) = &diag.last_raw_decode_mode {
            (mode.clone(), diag.last_raw_decode_reason.clone())
        } else if shares_gl {
            (
                "CPU".to_string(),
                Some("OpenGL backend does not support GPU RAW decoding".to_string()),
            )
        } else if kernels_failed {
            (
                "CPU".to_string(),
                Some("GPU decode shaders failed to compile".to_string()),
            )
        } else if let Some(limit) = cpu_limit {
            (
                "GPU".to_string(),
                Some(format!(
                    "CPU fallback active for >= {} MP",
                    (limit as f32 / 1_000_000.0).round() as u32
                )),
            )
        } else {
            ("GPU".to_string(), None)
        };

        GpuDiagnostics {
            adapter_name: diag.adapter_name.clone(),
            driver: diag.driver.clone(),
            driver_info: diag.driver_info.clone(),
            backend: diag.backend.clone(),
            device_type: diag.device_type.clone(),
            is_software: diag.is_software,
            raw_decoding_setting,
            raw_decoding_active,
            raw_decoding_reason,
            device_lost_count: diag.device_lost_count,
            context_recreation_count: diag.context_recreation_count,
            last_error: diag.last_error.clone(),
            last_preview_gpu_ms: diag.last_preview_gpu_ms,
            last_preview_readback_encode_ms: diag.last_preview_readback_encode_ms,
            last_preview_total_ms: diag.last_preview_total_ms,
            last_preview_width: diag.last_preview_width,
            last_preview_height: diag.last_preview_height,
            last_preview_interactive: diag.last_preview_interactive,
        }
    })
}

pub fn current_gpu_context(state: &AppState) -> Option<GpuContext> {
    state
        .gpu_context
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

static GPU_DEVICE_LOST: AtomicBool = AtomicBool::new(false);

static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

pub fn register_app_handle(app_handle: &tauri::AppHandle) {
    let _ = APP_HANDLE.set(app_handle.clone());
}

pub fn app_handle() -> Option<&'static tauri::AppHandle> {
    APP_HANDLE.get()
}

pub fn shared_gpu_context() -> Result<GpuContext, String> {
    let app_handle = app_handle().ok_or("GPU context requested before app setup")?;
    get_or_init_gpu_context(&app_handle.state::<AppState>(), app_handle)
}

#[derive(Clone)]
pub struct DecodeGpu {
    pub device: Arc<wgpu::Device>,
    pub queue: Arc<wgpu::Queue>,
    pub limits: wgpu::Limits,
    pub adapter: String,
}

struct DecodeSlot {
    owner: Arc<wgpu::Device>,
    gpu: DecodeGpu,
    lean: bool,
}

static DECODE_GPU: Mutex<Option<DecodeSlot>> = Mutex::new(None);
static DECODE_DEVICE_LOST: AtomicBool = AtomicBool::new(false);

pub fn adapter_label(adapter: &wgpu::Adapter) -> String {
    let info = adapter.get_info();
    format!(
        "{} ({:?}, {} {})",
        info.name, info.backend, info.driver, info.driver_info
    )
}

pub fn decode_gpu_context() -> Result<DecodeGpu, String> {
    let context = shared_gpu_context()?;
    if context.shares_one_gl_context() {
        return Err("the GL backend cannot run decoding next to rendering".into());
    }
    Ok(decode_gpu_for(&context))
}

pub fn release_decode_gpu(failed: &Arc<wgpu::Device>) -> bool {
    let mut slot = DECODE_GPU.lock().unwrap_or_else(|e| e.into_inner());
    let released = slot.as_ref().is_some_and(|slot| {
        !slot.lean
            && Arc::ptr_eq(&slot.gpu.device, failed)
            && !Arc::ptr_eq(&slot.gpu.device, &slot.owner)
    });
    if released {
        *slot = None;
    }
    released
}

fn decode_gpu_for(context: &GpuContext) -> DecodeGpu {
    let mut slot = DECODE_GPU.lock().unwrap_or_else(|e| e.into_inner());
    if DECODE_DEVICE_LOST.swap(false, Ordering::AcqRel) {
        *slot = None;
    }
    if let Some(existing) = slot.as_ref()
        && Arc::ptr_eq(&existing.owner, &context.device)
    {
        return existing.gpu.clone();
    }
    let adapter = adapter_label(&context.adapter);
    let lean = crate::decode::gpu_fallback::has_failed(&adapter);
    let opened = open_device(
        &context.adapter,
        "Decode Device",
        wgpu::Features::empty(),
        &context.limits,
        if lean {
            wgpu::MemoryHints::MemoryUsage
        } else {
            wgpu::MemoryHints::Performance
        },
        &DECODE_DEVICE_LOST,
    );
    let (device, queue) = opened.unwrap_or_else(|e| {
        log::warn!("Decoding on the display queue: {}", e);
        (Arc::clone(&context.device), Arc::clone(&context.queue))
    });
    let gpu = DecodeGpu {
        device,
        queue,
        limits: context.limits.clone(),
        adapter,
    };
    *slot = Some(DecodeSlot {
        owner: Arc::clone(&context.device),
        gpu: gpu.clone(),
        lean,
    });
    gpu
}

fn open_device(
    adapter: &wgpu::Adapter,
    label: &'static str,
    required_features: wgpu::Features,
    limits: &wgpu::Limits,
    memory_hints: wgpu::MemoryHints,
    lost: &'static AtomicBool,
) -> Result<(Arc<wgpu::Device>, Arc<wgpu::Queue>), String> {
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some(label),
        required_features,
        required_limits: limits.clone(),
        experimental_features: wgpu::ExperimentalFeatures::default(),
        memory_hints,
        trace: wgpu::Trace::Off,
        default_queue: wgpu::QueueDescriptor::default(),
    }))
    .map_err(|e| e.to_string())?;
    device.on_uncaptured_error(Arc::new(move |err: wgpu::Error| {
        let msg = err.to_string();
        log::error!("[wgpu-error] {}: {}", label, msg);
        record_gpu_error(label, &msg);
    }));
    device.set_device_lost_callback(move |reason, message| {
        if reason == wgpu::DeviceLostReason::Unknown {
            log::error!("{} lost: {}", label, message);
            record_device_lost(label, &message);
            lost.store(true, Ordering::Release);
        }
    });
    Ok((Arc::new(device), Arc::new(queue)))
}

pub fn get_or_init_gpu_context(
    state: &tauri::State<AppState>,
    #[cfg_attr(target_os = "android", allow(unused_variables))] app_handle: &tauri::AppHandle,
) -> Result<GpuContext, String> {
    let mut context_lock = match state.gpu_context.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            log::warn!(
                "GPU context lock was poisoned (previous crash). Wiping state to self-heal."
            );
            let mut guard = poisoned.into_inner();
            *guard = None;
            guard
        }
    };
    #[cfg(target_os = "linux")]
    let mut reused_wayland = None;
    if GPU_DEVICE_LOST.load(Ordering::Acquire) {
        log::warn!("Recreating GPU context after the device was lost.");
        with_diagnostics(|diag| {
            diag.context_recreation_count = diag.context_recreation_count.saturating_add(1);
        });
        if let Some(context) = context_lock.take() {
            #[cfg(target_os = "linux")]
            {
                reused_wayland = context
                    .display
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .take()
                    .and_then(|mut display| display.wayland.take());
            }
            *context.display.lock().unwrap_or_else(|e| e.into_inner()) = None;
            *context
                .viewer_display
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = None;
        }
        reset_render_state(state);
        GPU_DEVICE_LOST.store(false, Ordering::Release);
    }
    if let Some(context) = &*context_lock {
        return Ok(context.clone());
    }

    #[allow(unused_mut)]
    let mut instance_desc = wgpu::InstanceDescriptor::new_without_display_handle_from_env();

    #[cfg(target_os = "windows")]
    if std::env::var("WGPU_BACKEND").is_err() {
        instance_desc.backends = wgpu::Backends::PRIMARY;
    }

    #[cfg(target_os = "android")]
    let prefer_android_vulkan = std::env::var("WGPU_BACKEND").is_err();
    #[cfg(target_os = "android")]
    if prefer_android_vulkan {
        instance_desc.backends = wgpu::Backends::VULKAN;
    }

    crate::render::gpu::fallback::begin_attempt(
        &std::env::var("WGPU_BACKEND").unwrap_or_else(|_| "auto".to_string()),
    );

    #[allow(unused_mut)]
    let mut instance = wgpu::Instance::new(instance_desc);

    #[cfg(not(target_os = "android"))]
    let surface_opt = {
        let settings = load_settings(app_handle.clone()).unwrap_or_default();
        if settings.wgpu_renderer_enabled() {
            if let Some(window) = app_handle.get_webview_window("main") {
                #[cfg(target_os = "linux")]
                let created = match reused_wayland {
                    Some(wayland) => wayland
                        .create_surface(&instance)
                        .map(|surface| (surface, Some(wayland))),
                    None => surface_for_window(&instance, &window),
                };
                #[cfg(not(target_os = "linux"))]
                let created = surface_for_window(&instance, &window);
                match created {
                    Ok(surface) => Some(surface),
                    Err(e) => {
                        log::warn!(
                            "Failed to create surface, falling back to compute-only: {}",
                            e
                        );
                        #[cfg(target_os = "linux")]
                        WGPU_DISPLAY_FAILED.store(true, Ordering::Release);
                        None
                    }
                }
            } else {
                None
            }
        } else {
            None
        }
    };

    #[cfg(target_os = "android")]
    let surface_opt: Option<(wgpu::Surface, PlatformSurface)> = None;

    let adapter_result =
        pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: surface_opt.as_ref().map(|(surface, _)| surface),
            ..Default::default()
        }));

    #[cfg(target_os = "android")]
    let adapter_result = match adapter_result {
        Ok(adapter) => Ok(adapter),
        Err(vulkan_err) if prefer_android_vulkan => {
            log::warn!(
                "Android Vulkan adapter unavailable ({}), falling back to all wgpu backends",
                vulkan_err
            );
            let mut fallback_desc = wgpu::InstanceDescriptor::new_without_display_handle_from_env();
            fallback_desc.backends = wgpu::Backends::all();
            instance = wgpu::Instance::new(fallback_desc);
            pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: None,
                ..Default::default()
            }))
        }
        Err(e) => Err(e),
    };

    let adapter = adapter_result.map_err(|e| {
        crate::render::gpu::fallback::abandon_attempt();
        format!("Failed to find a wgpu adapter: {}", e)
    })?;

    let adapter_info = adapter.get_info();
    log::info!(
        "Using GPU adapter: {} ({:?}, {:?}, driver: {} {})",
        adapter_info.name,
        adapter_info.backend,
        adapter_info.device_type,
        adapter_info.driver,
        adapter_info.driver_info
    );
    #[cfg(target_os = "android")]
    {
        if adapter_info.device_type == wgpu::DeviceType::Cpu {
            log::warn!(
                "Android fell back to software GPU adapter '{}' ({:?}); preview and RAW performance will be degraded",
                adapter_info.name,
                adapter_info.backend
            );
        } else if adapter_info.backend != wgpu::Backend::Vulkan {
            log::warn!(
                "Android is using {:?} instead of Vulkan on adapter '{}'",
                adapter_info.backend,
                adapter_info.name
            );
        }
    }
    with_diagnostics(|diag| {
        diag.adapter_name = adapter_info.name.clone();
        diag.driver = adapter_info.driver.clone();
        diag.driver_info = adapter_info.driver_info.clone();
        diag.backend =
            backend_display_name(adapter_info.backend, adapter_info.device_type).to_string();
        diag.device_type = device_type_display_name(adapter_info.device_type).to_string();
        diag.is_software = adapter_info.device_type == wgpu::DeviceType::Cpu;
    });
    crate::render::gpu::fallback::adapter_chosen(&adapter_info);

    let mut required_features = wgpu::Features::empty();
    if adapter
        .features()
        .contains(wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES)
    {
        required_features |= wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    }
    if adapter_info.device_type == wgpu::DeviceType::IntegratedGpu
        && adapter
            .features()
            .contains(wgpu::Features::MAPPABLE_PRIMARY_BUFFERS)
    {
        required_features |= wgpu::Features::MAPPABLE_PRIMARY_BUFFERS;
    }

    let limits = adapter.limits();

    let (device, queue) = open_device(
        &adapter,
        "Processing Device",
        required_features,
        &limits,
        wgpu::MemoryHints::Performance,
        &GPU_DEVICE_LOST,
    )
    .inspect_err(|_| crate::render::gpu::fallback::abandon_attempt())?;

    #[cfg(not(target_os = "android"))]
    let display_opt = if let Some((surface, platform)) = surface_opt {
        let window = app_handle
            .get_webview_window("main")
            .ok_or("Failed to get main window")?;
        let size = window
            .inner_size()
            .unwrap_or(tauri::PhysicalSize::new(1280, 720));
        Some(build_wgpu_display(
            surface, &adapter, &device, &queue, size, false, platform,
        )?)
    } else {
        None
    };

    #[cfg(target_os = "android")]
    let display_opt = None;

    let new_context = GpuContext {
        instance,
        adapter,
        device,
        queue,
        limits,
        backend: adapter_info.backend,
        display: Arc::new(std::sync::Mutex::new(display_opt)),
        viewer_display: Arc::new(std::sync::Mutex::new(None)),
        pipelines: Arc::new(std::sync::OnceLock::new()),
        compute: Arc::new(std::sync::OnceLock::new()),
        motion_blur: Arc::new(std::sync::OnceLock::new()),
    };
    if !new_context.shares_one_gl_context() {
        let warm = new_context.clone();
        std::thread::spawn(move || {
            crate::decode::gpu_fallback::prepare(&decode_gpu_for(&warm));
            warm.compute
                .get_or_init(|| crate::render::gpu::compute::ComputePipelines::new(&warm.device))
                .warm(&warm.device);
        });
    }
    *context_lock = Some(new_context.clone());
    Ok(new_context)
}

#[derive(Clone)]
pub struct GpuContext {
    pub instance: wgpu::Instance,
    pub adapter: wgpu::Adapter,
    pub device: Arc<wgpu::Device>,
    pub queue: Arc<wgpu::Queue>,
    pub limits: wgpu::Limits,
    pub backend: wgpu::Backend,
    pub display: Arc<std::sync::Mutex<Option<WgpuDisplay>>>,
    pub viewer_display: Arc<std::sync::Mutex<Option<WgpuDisplay>>>,
    pub pipelines: Arc<OnceLock<Arc<GpuPipelines>>>,
    pub compute: Arc<OnceLock<crate::render::gpu::compute::ComputePipelines>>,
    pub motion_blur: Arc<OnceLock<crate::effects::motion_blur::MotionBlurPipelines>>,
}

impl GpuContext {
    pub fn shares_one_gl_context(&self) -> bool {
        self.backend == wgpu::Backend::Gl
    }

    pub fn display_for_label(
        &self,
        label: &str,
    ) -> Option<&Arc<std::sync::Mutex<Option<WgpuDisplay>>>> {
        match label {
            "main" => Some(&self.display),
            crate::platform::viewer_window::VIEWER_LABEL => Some(&self.viewer_display),
            _ => None,
        }
    }
}

pub fn lock_or_reset<'a, T>(
    mutex: &'a std::sync::Mutex<Option<T>>,
    name: &str,
) -> std::sync::MutexGuard<'a, Option<T>> {
    mutex.lock().unwrap_or_else(|poisoned| {
        log::warn!("{} lock was poisoned. Resetting to self-heal.", name);
        let mut guard = poisoned.into_inner();
        *guard = None;
        guard
    })
}

pub fn reset_render_state(state: &AppState) {
    *lock_or_reset(&state.gpu_processor, "GPU processor") = None;
    for target in PreviewTarget::ALL {
        *lock_or_reset(state.gpu_image_cache_for(target), "GPU image cache") = None;
    }
}

pub fn capture_errors<T>(
    device: &wgpu::Device,
    run: impl FnOnce() -> T,
) -> (T, Option<wgpu::Error>) {
    let out_of_memory = device.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
    let invalid = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let internal = device.push_error_scope(wgpu::ErrorFilter::Internal);
    let output = run();
    let internal = pollster::block_on(internal.pop());
    let invalid = pollster::block_on(invalid.pop());
    let error = pollster::block_on(out_of_memory.pop())
        .or(invalid)
        .or(internal);
    (output, error)
}
