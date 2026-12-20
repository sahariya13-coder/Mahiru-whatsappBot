const { igdl } = require("ruhend-scraper");
const { startLoading } = require('../lib/loadingCard');

// Store processed message IDs to prevent duplicates
const processedMessages = new Set();

// Function to extract unique media URLs with simple deduplication
function extractUniqueMedia(mediaData) {
    const uniqueMedia = [];
    const seenUrls = new Set();
    
    for (const media of mediaData) {
        if (!media.url) continue;
        
        // Only check for exact URL duplicates
        if (!seenUrls.has(media.url)) {
            seenUrls.add(media.url);
            uniqueMedia.push(media);
        }
    }
    
    return uniqueMedia;
}

// Function to validate media URL
function isValidMediaUrl(url) {
    if (!url || typeof url !== 'string') return false;
    
    // Accept any URL that looks like media
    return url.includes('cdninstagram.com') || 
           url.includes('instagram') || 
           url.includes('http');
}

async function instagramCommand(sock, chatId, message) {
    let loading = null;
    try {
        // Check if message has already been processed
        if (processedMessages.has(message.key.id)) {
            return;
        }
        
        // Add message ID to processed set
        processedMessages.add(message.key.id);
        
        // Clean up old message IDs after 5 minutes
        setTimeout(() => {
            processedMessages.delete(message.key.id);
        }, 5 * 60 * 1000);

        const text = message.message?.conversation || message.message?.extendedTextMessage?.text;
        
        if (!text) {
            return await sock.sendMessage(chatId, { 
                text: "ভিডিও ডাউনলোডের জন্য Instagram লিংক দিন।"
            });
        }

        // Check for various Instagram URL formats
        const instagramPatterns = [
            /https?:\/\/(?:www\.)?instagram\.com\//,
            /https?:\/\/(?:www\.)?instagr\.am\//,
            /https?:\/\/(?:www\.)?instagram\.com\/p\//,
            /https?:\/\/(?:www\.)?instagram\.com\/reel\//,
            /https?:\/\/(?:www\.)?instagram\.com\/tv\//
        ];

        const isValidUrl = instagramPatterns.some(pattern => pattern.test(text));
        
        if (!isValidUrl) {
            return await sock.sendMessage(chatId, { 
                text: "এটি সঠিক Instagram লিংক নয়। সঠিক পোস্ট, রিল অথবা ভিডিওর লিংক দিন।"
            });
        }

        loading = await startLoading(sock, chatId, { kind: 'Instagram Media', icon: '📸', quoted: message });
        await loading.set(20);
        const downloadData = await igdl(text);
        
        if (!downloadData || !downloadData.data || downloadData.data.length === 0) {
            if (!(await loading.fail("দেওয়া লিংকে মিডিয়া পাওয়া যায়নি। পোস্টটি ব্যক্তিগত হতে পারে অথবা লিংকটি ভুল।")))
                await sock.sendMessage(chatId, { text: "❌ দেওয়া লিংকে মিডিয়া পাওয়া যায়নি। পোস্টটি ব্যক্তিগত হতে পারে অথবা লিংকটি ভুল।" }, { quoted: message });
            return;
        }

        const mediaData = downloadData.data;
        
        // Simple deduplication - just remove exact URL duplicates
        const uniqueMedia = extractUniqueMedia(mediaData);
        
        // Limit to maximum 20 unique media items
        const mediaToDownload = uniqueMedia.slice(0, 20);
        
        if (mediaToDownload.length === 0) {
            if (!(await loading.fail("ডাউনলোড করার মতো মিডিয়া পাওয়া যায়নি।")))
                await sock.sendMessage(chatId, { text: "❌ ডাউনলোড করার মতো মিডিয়া পাওয়া যায়নি।" }, { quoted: message });
            return;
        }

        for (let i = 0; i < mediaToDownload.length; i++) {
            try {
                const media = mediaToDownload[i];
                const mediaUrl = media.url;

                // Check if URL ends with common video extensions
                const isVideo = /\.(mp4|mov|avi|mkv|webm)$/i.test(mediaUrl) || 
                              media.type === 'video' || 
                              text.includes('/reel/') || 
                              text.includes('/tv/');

                // Boro hoileo file-i (document), link na (Msk file rule)
                await require('../lib/fileRule').sendUrlAsWaFile(sock, chatId, mediaUrl, {
                    mime: isVideo ? 'video/mp4' : 'image/jpeg',
                    fileName: isVideo ? 'instagram-video.mp4' : 'instagram-image.jpg',
                    caption: "*Mahiru দিয়ে ডাউনলোড করা হয়েছে*", quoted: message,
                    onProgress: (b, total) => loading.setBytes(b, total, 15 + (75 * i / mediaToDownload.length), 15 + (75 * (i + 1) / mediaToDownload.length)),
                    onBeforeSend: () => (i === mediaToDownload.length - 1 ? loading.complete() : loading.set(15 + (75 * (i + 1) / mediaToDownload.length))),
                });
                
                // Add small delay between downloads to prevent rate limiting
                if (i < mediaToDownload.length - 1) {
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
                
            } catch (mediaError) {
                console.error(`Error downloading media ${i + 1}:`, mediaError);
                // Continue with next media if one fails
            }
        }

        await loading.remove();
    } catch (error) {
        console.error('Error in Instagram command:', error);
        if (loading && await loading.fail('Instagram অনুরোধটি সম্পন্ন করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, { 
            text: "❌ Instagram অনুরোধটি সম্পন্ন করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।"
        });
    }
}

module.exports = instagramCommand;
